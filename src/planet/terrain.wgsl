// Mirrors terrain.ts and noise.ts. Positions are metres relative to the tile
// centre; each octave carries the centre's lattice cell and fraction, computed
// in 64-bit, so no large coordinate is ever held in f32.

struct Octave {
  cell: vec3i,
  seed: u32,
  frac: vec3f,
  wavelength: f32,
}

struct Tile {
  center: vec3f,        // unnormalised cube point of the tile centre
  centerLength: f32,
  faceU: vec3f,
  quad: f32,            // cube-face units per grid quad
  faceV: vec3f,
  sea: f32,
  centerWarp: vec3f,
  spacing: f32,         // nominal metres between vertices
  parentSpacing: f32,
  slot: u32,
  octaves: array<Octave, 40>,
}

const RADIUS = 6360000.0;
const WARP = 0;
const CONTINENT = 6;
const MASK = 13;
const RIDGE = 16;
const DETAIL = 23;
const CLIMATE = 38;
const RIDGE_AMPLITUDE = 2800.0;
const RIDGE_MEAN = 0.53;
const WARP_AMPLITUDE = vec2f(60000.0, 8000.0);

// Grid: texel (tx, ty) lives at (tx + 1, ty + 1); the extra ring feeds normals.
const GRID = 71u;
const TEXELS = 69u;

@group(0) @binding(0) var<uniform> tile: Tile;
@group(0) @binding(1) var<storage, read_write> grid: array<vec4f>; // height, parent-cutoff height, mountain mask, tint
@group(0) @binding(2) var heightOut: texture_storage_2d_array<rg32float, write>;
@group(0) @binding(3) var albedoOut: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(4) var normalOut: texture_storage_2d_array<rgba8snorm, write>;

fn hash(p: vec3i, seed: u32) -> u32 {
  let q = bitcast<vec3u>(p);
  var h = (q.x * 0x8da6b343u) ^ (q.y * 0xd8163841u) ^ (q.z * 0xcb1ab31fu) ^ seed;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}

fn corner(p: vec3i, seed: u32, d: vec3f) -> f32 {
  let h = hash(p, seed);
  let g = vec3f(vec3u(h & 1023u, (h >> 10u) & 1023u, (h >> 20u) & 1023u)) / 511.5 - 1.0;
  return dot(g, d);
}

fn noise(i: i32, local: vec3f) -> f32 {
  let seed = tile.octaves[i].seed;
  let p = tile.octaves[i].frac + local / tile.octaves[i].wavelength;
  let base = floor(p);
  let c = tile.octaves[i].cell + vec3i(base);
  let f = p - base;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let x00 = mix(corner(c, seed, f), corner(c + vec3i(1, 0, 0), seed, f - vec3f(1, 0, 0)), u.x);
  let x10 = mix(corner(c + vec3i(0, 1, 0), seed, f - vec3f(0, 1, 0)), corner(c + vec3i(1, 1, 0), seed, f - vec3f(1, 1, 0)), u.x);
  let x01 = mix(corner(c + vec3i(0, 0, 1), seed, f - vec3f(0, 0, 1)), corner(c + vec3i(1, 0, 1), seed, f - vec3f(1, 0, 1)), u.x);
  let x11 = mix(corner(c + vec3i(0, 1, 1), seed, f - vec3f(0, 1, 1)), corner(c + vec3i(1, 1, 1), seed, f - vec3f(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z) * 1.5;
}

// Direction of a grid vertex minus the centre direction, without cancellation.
fn directionDelta(vertex: vec2f) -> vec3f {
  let a = (vertex - 32.0) * tile.quad;
  let d = a.x * tile.faceU + a.y * tile.faceV;
  let l = tile.centerLength;
  let q = (2.0 * dot(tile.center, d) + dot(d, d)) / (l * l);
  let s = sqrt(1.0 + q);
  return (d - tile.center * (q / (1.0 + s))) / (l * s);
}

// Zero below twice the sample spacing; full from 2.6 times it.
fn octaveWeights(wavelength: f32) -> vec2f {
  let spacing = vec2f(tile.spacing, tile.parentSpacing);
  return saturate((wavelength / (2.0 * spacing) - 1.0) / 0.3);
}

struct Sample {
  height: vec2f, // this level, parent level
  mountain: f32,
  tint: f32,
}

fn terrain(delta: vec3f) -> Sample {
  let local = delta * RADIUS;
  var warp = vec3f(0.0);
  for (var layer = 0; layer < 2; layer++) {
    let i = WARP + layer * 3;
    warp += WARP_AMPLITUDE[layer] * vec3f(noise(i, local), noise(i + 1, local), noise(i + 2, local));
  }
  let p = local + (warp - tile.centerWarp);

  var c = 0.0;
  var gain = 1.0;
  for (var i = CONTINENT; i < MASK; i++) {
    c += gain * noise(i, p);
    gain *= 0.6;
  }
  let d = c - tile.sea;
  let land = smoothstep(-0.02, 0.08, d);
  var base: f32;
  if (d > 0.0) {
    base = 150.0 * saturate(d * 10.0) + 1100.0 * d;
  } else {
    base = -150.0 * saturate(-d * 20.0) - 3800.0 * smoothstep(0.02, 0.55, -d) + 1500.0 * d;
  }
  let mountain = smoothstep(0.0, 0.4, d) * smoothstep(0.0, 0.5, noise(MASK, p) + 0.5 * noise(MASK + 1, p));
  let hills = land * smoothstep(-0.1, 0.35, noise(MASK + 2, p));

  var ridges = vec2f(0.0);
  if (mountain > 0.0) {
    var weight = vec2f(1.0);
    var amplitude = RIDGE_AMPLITUDE;
    for (var i = RIDGE; i < DETAIL; i++) {
      let w = octaveWeights(tile.octaves[i].wavelength);
      var v = RIDGE_MEAN;
      if (w.x > 0.0) {
        v = max(1.0 - abs(2.0 * noise(i, p)), 0.0);
        v *= v;
      }
      let s = mix(vec2f(RIDGE_MEAN), vec2f(v), w) * weight;
      ridges += amplitude * s;
      weight = saturate(s * 1.7);
      amplitude *= 0.5;
    }
  }

  let rough = 0.006 + 0.035 * hills + 0.09 * mountain;
  var detail = vec2f(0.0);
  var tint = 0.0;
  for (var i = DETAIL; i < CLIMATE; i++) {
    let wavelength = tile.octaves[i].wavelength;
    let w = octaveWeights(wavelength);
    if (w.x <= 0.0) { break; }
    let n = noise(i, p);
    detail += w * (wavelength * select(1.0, 0.6, wavelength < 64.0) * n);
    if (wavelength == 512.0 || wavelength == 32.0) { tint += w.x * n; }
  }

  var h = base + mountain * ridges + rough * detail;
  h = select(h, 6000.0 + 3000.0 * tanh((h - 6000.0) / 3000.0), h > vec2f(6000.0));
  return Sample(clamp(h, vec2f(-8000.0), vec2f(9000.0)), mountain, tint);
}

@compute @workgroup_size(8, 8)
fn heights(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= GRID || id.y >= GRID) { return; }
  let vertex = vec2f(id.xy) - 3.0;
  let s = terrain(directionDelta(vertex));
  grid[id.y * GRID + id.x] = vec4f(s.height, s.mountain, s.tint);
}

fn parentAt(g: vec2u) -> f32 {
  return grid[g.y * GRID + g.x].y;
}

struct Climate {
  temperature: f32,
  moisture: f32,
}

fn climate(dir: vec3f, delta: vec3f, height: f32) -> Climate {
  let local = delta * RADIUS;
  let a = noise(CLIMATE, local);
  let b = noise(CLIMATE + 1, local);
  let sinLat = min(abs(dir.z), 1.0);
  let lat = asin(sinLat);
  let dry = (lat - 0.45) / 0.18;
  let wet = lat / 0.2;
  return Climate(
    29.0 - 46.0 * sinLat * sinLat - 0.0065 * max(height, 0.0) + 6.0 * b,
    saturate(0.52 + 0.8 * a + 0.4 * b - 0.3 * exp(-dry * dry) + 0.25 * exp(-wet * wet)),
  );
}

fn surface(k: Climate, height: f32, slope: f32, mountain: f32, tint: f32) -> vec4f {
  let desert = vec3f(0.42, 0.29, 0.15);
  let dryGrass = vec3f(0.23, 0.20, 0.075);
  let grass = vec3f(0.085, 0.15, 0.035);
  let forest = vec3f(0.028, 0.072, 0.022);
  let tundra = vec3f(0.16, 0.14, 0.095);
  let rock = mix(vec3f(0.13, 0.115, 0.10), vec3f(0.22, 0.18, 0.14), saturate(0.5 + tint));
  let snow = vec3f(0.74, 0.76, 0.80);
  let beach = vec3f(0.46, 0.37, 0.22);

  let m = k.moisture + 0.12 * tint;
  var color = mix(desert, dryGrass, smoothstep(0.22, 0.38, m));
  color = mix(color, grass, smoothstep(0.36, 0.52, m));
  color = mix(color, forest, smoothstep(0.55, 0.68, m) * smoothstep(1.0, 8.0, k.temperature));
  color = mix(color, tundra, 1.0 - smoothstep(-2.0, 7.0, k.temperature));
  color *= 1.0 + 0.22 * clamp(tint, -1.0, 1.0);
  color = mix(color, beach, (1.0 - smoothstep(2.0, 6.0, height + 2.0 * tint)) * smoothstep(-2.0, 6.0, k.temperature));
  color = mix(color, rock, max(smoothstep(0.08, 0.22, slope), 0.7 * smoothstep(1800.0, 3500.0, height + 600.0 * tint) * mountain));
  let snowy = (1.0 - smoothstep(-8.0, -2.0, k.temperature + 4.0 * tint)) * (1.0 - smoothstep(0.2, 0.45, slope));
  color = mix(color, snow, snowy);
  var roughness = mix(0.92, 0.55, snowy);
  if (height < 0.0) {
    color = mix(beach * 0.7, vec3f(0.09, 0.085, 0.07), smoothstep(5.0, 200.0, -height));
    roughness = 0.9;
  }
  return vec4f(color, roughness);
}

@compute @workgroup_size(8, 8)
fn shade(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= TEXELS || id.y >= TEXELS) { return; }
  let g = id.xy + 1u;
  let here = grid[g.y * GRID + g.x];
  let vertex = vec2f(id.xy) - 2.0;
  let delta = directionDelta(vertex);
  let dir = tile.center / tile.centerLength + delta;

  // The parent has a vertex on every even texel. Elsewhere its mesh is linear
  // along a grid edge, or along the diagonal from (0,1) to (1,0).
  let odd = id.xy & vec2u(1u);
  var parent = here.y;
  if (tile.parentSpacing == tile.spacing) {
    parent = here.x; // root tiles have no parent
  } else if (odd.x == 1u && odd.y == 1u) {
    parent = 0.5 * (parentAt(g + vec2u(1u, 0u) - vec2u(0u, 1u)) + parentAt(g + vec2u(0u, 1u) - vec2u(1u, 0u)));
  } else if (odd.x == 1u) {
    parent = 0.5 * (parentAt(g - vec2u(1u, 0u)) + parentAt(g + vec2u(1u, 0u)));
  } else if (odd.y == 1u) {
    parent = 0.5 * (parentAt(g - vec2u(0u, 1u)) + parentAt(g + vec2u(0u, 1u)));
  }

  // Central differences of the displaced sphere.
  let deltaU = directionDelta(vertex + vec2f(1.0, 0.0)) - directionDelta(vertex - vec2f(1.0, 0.0));
  let deltaV = directionDelta(vertex + vec2f(0.0, 1.0)) - directionDelta(vertex - vec2f(0.0, 1.0));
  let e = grid[g.y * GRID + g.x + 1u].x;
  let w = grid[g.y * GRID + g.x - 1u].x;
  let n = grid[(g.y + 1u) * GRID + g.x].x;
  let s = grid[(g.y - 1u) * GRID + g.x].x;
  let du = deltaU * (RADIUS + 0.5 * (e + w)) + dir * (e - w);
  let dv = deltaV * (RADIUS + 0.5 * (n + s)) + dir * (n - s);
  let normal = normalize(cross(du, dv));

  let k = climate(dir, delta, here.x);
  let albedo = surface(k, here.x, 1.0 - dot(normal, dir), here.z, here.w);

  textureStore(heightOut, id.xy, tile.slot, vec4f(here.x, parent, 0.0, 0.0));
  textureStore(albedoOut, id.xy, tile.slot, albedo);
  textureStore(normalOut, id.xy, tile.slot, vec4f(normal, 0.0));
}
