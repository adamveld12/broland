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
  octaves: array<Octave, 45>,
}

const RADIUS = 6360000.0;
const WARP = 0;
const CONTINENT = 6;
const MASK = 13;
const RIDGE = 16;
const DETAIL = 23;
const CLIMATE = 38;
const CLIMATE_END = 45;
const RIDGE_AMPLITUDE = 3200.0;
const RIDGE_MEAN = 0.53;
const WARP_AMPLITUDE = vec2f(60000.0, 8000.0);

// Grid: texel (tx, ty) lives at (tx + 2, ty + 2); the extra rings feed the
// filter, the parent's filter at twice the step, and normals.
const GRID = 73u;
const TEXELS = 69u;

struct Point {
  height: f32,
  parentHeight: f32,
  crest: f32,        // mountain mask times ridge height
  tint: f32,         // metre-to-kilometre colour variation
  patches: vec3f,    // ground cover at 2 to 16 m: soil, stone, brightness
  mountain: f32,
  material: vec4f,   // see Shaped
  blend: vec2f,      // b of the vertex and of the parent's
  smoothed: vec2f,   // height and parent height after the filter
  growth: f32,       // see Shaped
}

@group(0) @binding(0) var<uniform> tile: Tile;
@group(0) @binding(1) var<storage, read_write> grid: array<Point>;
@group(0) @binding(2) var heightOut: texture_storage_2d_array<rg32float, write>;
@group(0) @binding(3) var albedoOut: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(4) var normalOut: texture_storage_2d_array<rgba8snorm, write>;
@group(0) @binding(5) var coverOut: texture_storage_2d_array<rgba8unorm, write>;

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

fn terrain(delta: vec3f) -> Point {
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
    base = 150.0 * saturate(d * 10.0) + 1800.0 * d;
  } else {
    base = -150.0 * saturate(-d * 20.0) - 3800.0 * smoothstep(0.02, 0.55, -d) + 1500.0 * d;
  }
  let mountain = smoothstep(0.0, 0.3, d)
    * smoothstep(0.45, 1.0, 1.0 - abs(2.2 * noise(MASK, p)))
    * smoothstep(-0.25, 0.25, noise(MASK + 1, p));
  let hillNoise = noise(MASK + 2, p);
  let hills = land * smoothstep(-0.1, 0.35, hillNoise);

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

  let rough = 0.006 + 0.05 * hills + 0.09 * mountain;
  var detail = vec2f(0.0);
  var micro = vec2f(0.0);
  var tint = 0.0;
  var patches = vec3f(0.0);
  for (var i = DETAIL; i < CLIMATE; i++) {
    let wavelength = tile.octaves[i].wavelength;
    let w = octaveWeights(wavelength);
    if (w.x <= 0.0) { break; }
    let n = noise(i, p);
    let value = w * (wavelength * select(1.0, 0.6, wavelength < 64.0) * n);
    if (wavelength > 16.0) { detail += value; } else { micro += value; }
    if (wavelength == 512.0 || wavelength == 32.0) { tint += w.x * n; }
    if (wavelength == 16.0) { patches.x += 0.6 * w.x * n; }
    if (wavelength == 8.0) { patches.y += 0.6 * w.x * n; }
    if (wavelength == 4.0) { patches.x += w.x * n; patches.z += w.x * n; }
    if (wavelength == 2.0) { patches.y += w.x * n; patches.x += 0.4 * w.x * n; patches.z += w.x * n; }
  }

  var h = base + mountain * ridges + rough * detail + max(rough, 0.08) * micro;
  let keep = smoothstep(0.004, 0.05, d) * (1.0 - smoothstep(0.35, 0.5, hillNoise));
  h = select(h, h + (25.0 + (h - 25.0) * 0.03 - h) * keep, h < vec2f(25.0));
  h = select(h, 6000.0 + 3000.0 * tanh((h - 6000.0) / 3000.0), h > vec2f(6000.0));
  h = clamp(h, vec2f(-8000.0), vec2f(9000.0));
  return Point(h.x, h.y, mountain * ridges.x / RIDGE_AMPLITUDE, tint, patches, mountain, vec4f(0.0), vec2f(0.0), vec2f(0.0), 1.0);
}

@compute @workgroup_size(8, 8)
fn heights(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= GRID || id.y >= GRID) { return; }
  let vertex = vec2f(id.xy) - 4.0;
  let delta = directionDelta(vertex);
  var point = terrain(delta);
  if (shape[0] + shape[1] > 0.0) {
    // The parent height gets the same treatment at the parent's spacing, or levels would crack.
    let own = shape_height(delta * RADIUS, point.height, 0u, tile.spacing);
    let parent = shape_height(delta * RADIUS, point.parentHeight, 1u, tile.parentSpacing);
    point.parentHeight = parent.height;
    point.height = own.height;
    point.material = own.material;
    point.growth = own.growth;
    point.blend = vec2f(own.blend, parent.blend);
  }
  grid[id.y * GRID + id.x] = point;
}

// 3x3 Gaussian over the modified heights where b is not zero, against aliasing
// (section 5.2). The parent's samples lie two vertices apart.
@compute @workgroup_size(8, 8)
fn smoothing(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= GRID || id.y >= GRID) { return; }
  let at = id.y * GRID + id.x;
  var result = vec2f(grid[at].height, grid[at].parentHeight);
  for (var k = 0u; k < 2u; k++) {
    let reach = k + 1u;
    if (grid[at].blend[k] <= 0.0 || any(id.xy < vec2u(reach)) || any(id.xy + reach >= vec2u(GRID))) { continue; }
    var sum = 0.0;
    for (var j = 0u; j < 3u; j++) {
      for (var i = 0u; i < 3u; i++) {
        let n = (id.y + j * reach - reach) * GRID + id.x + i * reach - reach;
        let weight = f32((1u + (i & 1u)) * (1u + (j & 1u)));
        sum += weight * select(grid[n].parentHeight, grid[n].height, k == 0u);
      }
    }
    result[k] = sum / 16.0;
  }
  grid[at].smoothed = result;
}

fn parentAt(g: vec2u) -> f32 {
  return grid[g.y * GRID + g.x].smoothed.y;
}

struct Climate {
  temperature: f32,
  moisture: f32,
  breakup: f32, // noise down to 256 m, for ragged snow and rock lines
  spread: f32,  // standard deviation of the moisture the tile leaves out
}

fn climate(dir: vec3f, delta: vec3f, height: f32) -> Climate {
  let local = delta * RADIUS;
  var gain = array<f32, 7>(0.7, 0.45, 0.36, 0.3, 0.22, 0.15, 0.1);
  var n = array<f32, 7>();
  var wet = 0.0;
  var missing = 0.0;
  for (var i = CLIMATE; i < CLIMATE_END; i++) {
    let w = octaveWeights(tile.octaves[i].wavelength).x;
    let k = i - CLIMATE;
    missing += gain[k] * gain[k] * (1.0 - w * w);
    if (w <= 0.0) { continue; }
    n[k] = w * noise(i, local);
    wet += gain[k] * n[k];
  }
  let sinLat = min(abs(dir.z), 1.0);
  let lat = asin(sinLat);
  let dry = (lat - 0.45) / 0.18;
  let rain = lat / 0.2;
  return Climate(
    29.0 - 46.0 * sinLat * sinLat - 0.0065 * max(height, 0.0) + 5.0 * n[1] + 3.0 * (n[3] + n[5]),
    saturate(0.5 + wet + 0.2 * (1.0 - smoothstep(20.0, 450.0, height)) - 0.25 * smoothstep(500.0, 2800.0, height)
      - 0.22 * exp(-dry * dry) + 0.25 * exp(-rain * rain)),
    n[2] + 0.8 * n[3] + 0.6 * n[4] + 0.5 * n[5] + 0.4 * n[6],
    0.3 * sqrt(missing),
  );
}

fn surface(k: Climate, at: Point, slope: f32) -> vec4f {
  let height = at.height;
  let tint = at.tint;
  let desert = vec3f(0.42, 0.29, 0.15);
  let dryGrass = vec3f(0.23, 0.19, 0.07);
  let grass = vec3f(0.08, 0.145, 0.032);
  let tundra = vec3f(0.15, 0.13, 0.09);
  let rock = mix(vec3f(0.10, 0.09, 0.082), vec3f(0.24, 0.19, 0.145), saturate(0.5 + tint + 0.6 * k.breakup));
  let soil = vec3f(0.17, 0.105, 0.055);
  let stone = vec3f(0.23, 0.215, 0.19);
  let snow = vec3f(0.74, 0.76, 0.80);
  let beach = vec3f(0.46, 0.37, 0.22);

  let m = k.moisture + 0.05 * tint;
  var color = mix(desert, vec3f(0.25, 0.13, 0.07), smoothstep(-0.15, 0.3, k.breakup + 0.5 * tint));
  color = mix(color, vec3f(0.22, 0.17, 0.12), smoothstep(500.0, 1800.0, height + 500.0 * k.breakup));
  color = mix(color, dryGrass, smoothstep(0.24, 0.38, m));
  color = mix(color, grass, smoothstep(0.38, 0.52, m));
  color = mix(color, tundra, 1.0 - smoothstep(-2.0, 7.0, k.temperature));
  color *= 1.0 + 0.22 * clamp(tint + 0.5 * k.breakup, -1.0, 1.0);

  // Ground seen from close by: bare soil where cover is thin, then stones.
  // Tufts of dry and lush growth a few metres across.
  let green = smoothstep(0.24, 0.45, m);
  color = mix(color, vec3f(0.21, 0.19, 0.05), 0.75 * green * smoothstep(-0.05, 0.25, at.patches.y - 0.5 * at.patches.z));
  let bare = smoothstep(0.05, 0.28, at.patches.x + 0.5 * (0.5 - m));
  color = mix(color, mix(soil, desert * 0.65, 1.0 - smoothstep(0.24, 0.42, m)), 0.8 * bare);
  color = mix(color, stone, smoothstep(0.42, 0.56, at.patches.y + 0.15 * at.mountain));
  color *= 1.0 + 0.8 * clamp(at.patches.z, -0.7, 0.8);

  color = mix(color, beach, (1.0 - smoothstep(2.0, 6.0, height + 2.0 * tint)) * smoothstep(-2.0, 6.0, k.temperature));

  // Crests show rock even where the tile is too coarse to resolve their slopes.
  let craggy = smoothstep(0.25, 0.7, at.crest + 0.25 * k.breakup + 0.1 * tint);
  color = mix(color, rock, max(smoothstep(0.07, 0.2, slope + 0.03 * k.breakup), 0.9 * craggy));

  // Steep faces shed snow; crests are windier and colder than the valleys.
  let cold = k.temperature + 4.0 * k.breakup + 2.0 * tint - 3.0 * at.crest;
  let snowy = (1.0 - smoothstep(-12.0, -5.0, cold)) * (1.0 - smoothstep(0.08, 0.3, slope + 0.05 * k.breakup));
  color = mix(color, snow, snowy);
  var roughness = mix(0.92, 0.55, snowy);
  if (height < 0.0) {
    color = mix(beach * 0.7, vec3f(0.09, 0.085, 0.07), smoothstep(5.0, 200.0, -height));
    roughness = 0.9;
  }
  return vec4f(color, roughness);
}

// A bank of sand or stone close to the local ground's colour, the bed under
// water, road surfaces, and the colour of water too narrow to shape the ground.
fn features_surface(ground: vec4f, at: Point) -> vec4f {
  let m = at.material;
  let grain = 1.0 + 0.2 * clamp(at.patches.z, -0.6, 0.6);
  let sand = vec3f(0.27, 0.22, 0.14) * grain;
  var color = mix(ground, vec4f(mix(ground.rgb, sand, 0.65), 0.85), saturate(m.y));
  // Too far for the water's own surface to be sure to show, the bed looks like water.
  let far = smoothstep(4.0, 24.0, tile.spacing);
  let bed = mix(vec4f(sand * 0.45, 0.5), vec4f(0.025, 0.055, 0.06, 0.25), far);
  color = mix(color, bed, m.x);
  let road = select(vec4f(vec3f(0.2, 0.17, 0.13) * grain, 0.9), vec4f(vec3f(0.05) * grain, 0.75), m.z > 1.0);
  color = mix(color, road, saturate(m.z));
  return mix(color, vec4f(0.025, 0.055, 0.06, 0.25), m.w);
}

@compute @workgroup_size(8, 8)
fn shade(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= TEXELS || id.y >= TEXELS) { return; }
  let g = id.xy + 2u;
  var here = grid[g.y * GRID + g.x];
  here.height = here.smoothed.x;
  let vertex = vec2f(id.xy) - 2.0;
  let delta = directionDelta(vertex);
  let dir = tile.center / tile.centerLength + delta;

  // The parent has a vertex on every even texel. Elsewhere its mesh is linear
  // along a grid edge, or along the diagonal from (0,1) to (1,0).
  let odd = id.xy & vec2u(1u);
  var parent = here.smoothed.y;
  if (tile.parentSpacing == tile.spacing) {
    parent = here.height; // root tiles have no parent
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
  let e = grid[g.y * GRID + g.x + 1u].smoothed.x;
  let w = grid[g.y * GRID + g.x - 1u].smoothed.x;
  let n = grid[(g.y + 1u) * GRID + g.x].smoothed.x;
  let s = grid[(g.y - 1u) * GRID + g.x].smoothed.x;
  let du = deltaU * (RADIUS + 0.5 * (e + w)) + dir * (e - w);
  let dv = deltaV * (RADIUS + 0.5 * (n + s)) + dir * (n - s);
  let normal = normalize(cross(du, dv));

  let k = climate(dir, delta, here.height);
  let albedo = features_surface(surface(k, here, 1.0 - dot(normal, dir)), here);

  textureStore(heightOut, id.xy, tile.slot, vec4f(here.height, parent, 0.0, 0.0));
  textureStore(albedoOut, id.xy, tile.slot, albedo);
  textureStore(normalOut, id.xy, tile.slot, vec4f(normal, 0.0));

  let cosSlope = clamp(dot(normal, dir), 0.1, 1.0);
  var cover = forest_cover(dir, here.height, sqrt(max(1.0 - cosSlope * cosSlope, 0.0)) / cosSlope,
    k.temperature, k.moisture, 2.0 * k.spread,
    octaveWeights(forest_STAND).x, octaveWeights(forest_GROVE).x);
  // Coarse tiles flatten mountains; the crest measure still knows where rock is.
  let craggy = smoothstep(0.25, 0.7, here.crest);
  cover.x *= 1.0 - 0.9 * craggy * (1.0 - octaveWeights(2000.0).x);
  cover.x *= here.growth;
  textureStore(coverOut, id.xy, tile.slot, vec4f(cover, 0.0, 0.0));
}
