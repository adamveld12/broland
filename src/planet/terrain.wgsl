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
  painted: u32,         // 1 if paint_words holds this tile's samples
  octaves: array<Octave, 46>,
  discs: forest_Tile,   // see src/forest/discs.wgsl
}

const WARP = 0;
const CONTINENT = 6;
const MASK = 13;
const RIDGE = 16;
// Ridge octaves below this have their slope followed by the gullies.
const RIDGE_SLOPED = 22;
const DETAIL = 23;
const CLIMATE = 39;
const CLIMATE_END = 46;
const RIDGE_AMPLITUDE = 3200.0;
const RIDGE_MEAN = 0.53;
const WARP_AMPLITUDE = vec2f(60000.0, 8000.0);

// Heights: texel (tx, ty) lives at (tx + 2, ty + 2) of the grid; the extra
// rings feed the filter and the parent's filter at twice the step.
const GRID = 73u;
const TEXELS = 69u;
// Albedo, normal and cover, as in contracts.ts: SPLIT samples per mesh quad and
// a border of two texels, plus a ring for the normals: texel (tx, ty) lives at
// (tx + 1, ty + 1) of a grid whose sample (x, y) lies at vertex
// ((x, y) - 3) / SPLIT. It is filled after the heights, in the same buffer.
const SPLIT = ${SPLIT}.0;
const FINE_TEXELS = ${TEXELS}u;
const FINE_GRID = FINE_TEXELS + 2u;
// Rows of the height grid the detail grid interpolates between, from row 2.
const ROWS = 70u;
// Vertices per wavelength from which the detail grid interpolates a term from
// the vertices instead of evaluating it at each sample.
const HOLD = 8.0;

// The slowly varying terms at a vertex, for the detail grid.
struct Held {
  warp: vec4f,   // warp from the centre's; w: continent
  mask: vec4f,   // the two mountain noises and the hills'; w: ridges
  slope: vec4f,  // rise per metre of ridges and large detail; w: large detail
  air: vec4f,    // wet, warmth, patches, breakup of the large climate noise
  misc: vec4f,   // xy: the desert's noises; z: tint; w: large detail unpainted
  mark: vec4f,   // of the large landforms, see Form
  rise: vec4f,   // slope the large landforms add; w: their height
}

var<private> held: Held;
// Set for the detail pass. A constant of the pipeline, or the branches it
// guards would change how the mesh's heights round.
override FROM_VERTICES = false;

fn holds(wavelength: f32) -> bool {
  return wavelength >= HOLD * tile.spacing;
}

// Whether `held` came from the vertices, so that its terms are not evaluated.
// Tiles too coarse to hold even the finest ridges evaluate everything.
fn holding() -> bool {
  return FROM_VERTICES && holds(2048.0);
}

// Sample spacings of the level being evaluated and of its parent.
var<private> spacings: vec2f;
// The yards and fields over the texel that surface() colours, as Plotted.color.
var<private> plotted: vec4f;

struct Point {
  height: f32,
  parentHeight: f32,
  crest: f32,        // mountain mask times ridge height
  tint: f32,         // metre-to-kilometre colour variation
  patches: vec3f,    // ground cover at 2 to 16 m: soil, stone, brightness
  mountain: f32,
  material: vec4f,   // see Shaped
  growth: f32,       // see Shaped
  paving: f32,       // see Shaped
  gully: f32,        // see land_gully
  water: f32,        // see Shaped
  mark: vec4f,       // see Form
  air: vec4f,        // the vertex's Air, kept for shading
  blend: vec2f,      // b of the vertex and of the parent's
  smoothed: vec2f,   // height and parent height after the filter
}

@group(0) @binding(0) var<uniform> tile: Tile;
@group(0) @binding(1) var<storage, read_write> grid: array<Point>;
@group(0) @binding(2) var heightOut: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(3) var albedoOut: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(4) var normalOut: texture_storage_2d_array<rgba8snorm, write>;
@group(0) @binding(5) var coverOut: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(8) var<storage, read_write> kept: array<Held>;
// `kept` interpolated along u: FINE_GRID samples by ROWS vertex rows.
@group(0) @binding(9) var<storage, read_write> spread: array<Held>;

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
  return noise_seeded(i, local, tile.octaves[i].seed);
}

fn noise_seeded(i: i32, local: vec3f, seed: u32) -> f32 {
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

fn corner_slope(p: vec3i, seed: u32, d: vec3f) -> vec4f {
  let h = hash(p, seed);
  let g = vec3f(vec3u(h & 1023u, (h >> 10u) & 1023u, (h >> 20u) & 1023u)) / 511.5 - 1.0;
  return vec4f(g, dot(g, d));
}

// noise_seeded, with its change per metre in xyz and itself in w.
fn noise_slope(i: i32, local: vec3f, seed: u32) -> vec4f {
  let p = tile.octaves[i].frac + local / tile.octaves[i].wavelength;
  let base = floor(p);
  let c = tile.octaves[i].cell + vec3i(base);
  let f = p - base;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let du = 30.0 * f * f * (f - 1.0) * (f - 1.0);
  let c000 = corner_slope(c, seed, f);
  let c100 = corner_slope(c + vec3i(1, 0, 0), seed, f - vec3f(1, 0, 0));
  let c010 = corner_slope(c + vec3i(0, 1, 0), seed, f - vec3f(0, 1, 0));
  let c110 = corner_slope(c + vec3i(1, 1, 0), seed, f - vec3f(1, 1, 0));
  let c001 = corner_slope(c + vec3i(0, 0, 1), seed, f - vec3f(0, 0, 1));
  let c101 = corner_slope(c + vec3i(1, 0, 1), seed, f - vec3f(1, 0, 1));
  let c011 = corner_slope(c + vec3i(0, 1, 1), seed, f - vec3f(0, 1, 1));
  let c111 = corner_slope(c + vec3i(1, 1, 1), seed, f - vec3f(1, 1, 1));
  let x00 = mix(c000, c100, u.x);
  let x10 = mix(c010, c110, u.x);
  let x01 = mix(c001, c101, u.x);
  let x11 = mix(c011, c111, u.x);
  let y0 = mix(x00, x10, u.y);
  let y1 = mix(x01, x11, u.y);
  let mixed = mix(y0, y1, u.z);
  let along = vec3f(
    mix(mix(c100.w - c000.w, c110.w - c010.w, u.y), mix(c101.w - c001.w, c111.w - c011.w, u.y), u.z),
    mix(x10.w - x00.w, x11.w - x01.w, u.z),
    y1.w - y0.w);
  return vec4f((mixed.xyz + along * du) / tile.octaves[i].wavelength, mixed.w) * 1.5;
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
  return saturate((wavelength / (2.0 * spacings) - 1.0) / 0.3);
}

// As reliefOf in terrain.ts.
fn relief_of(wavelength: f32) -> f32 {
  return wavelength * select(select(1.0, 0.6, wavelength < 64.0), 1.2, wavelength == 4.0 || wavelength < 2.0);
}

// As stones.ts: per biome, the stones' height in metres and how ridged they are.
const STONE_HEIGHT = array<f32, 10>(0.08, 0.07, 0.08, 0.12, 0.09, 0.08, 0.03, 0.12, 0.12, 0.4);
const STONE_RIDGED = array<f32, 10>(0.2, 0.3, 0.6, 0.7, 0.4, 0.2, 0.0, 0.5, 0.6, 1.0);
const MOUNTAIN_STONES = 0.4;

fn terrain(delta: vec3f, paint: Paint) -> Point {
  let dir = tile.center / tile.centerLength + delta;
  let local = delta * body_RADIUS;
  if (!holding()) {
    var warp = vec3f(0.0);
    for (var layer = 0; layer < 2; layer++) {
      let i = WARP + layer * 3;
      warp += WARP_AMPLITUDE[layer] * vec3f(noise(i, local), noise(i + 1, local), noise(i + 2, local));
    }
    let warped = local + (warp - tile.centerWarp);
    var sum = 0.0;
    var gain = 1.0;
    for (var i = CONTINENT; i < MASK; i++) {
      sum += gain * noise(i, warped);
      gain *= 0.6;
    }
    held.warp = vec4f(warp - tile.centerWarp, sum);
    held.mask = vec4f(noise(MASK, warped), noise(MASK + 1, warped), noise(MASK + 2, warped), 0.0);
  }
  let p = local + held.warp.xyz;
  let c = held.warp.w;
  let d = c - tile.sea;
  let land = smoothstep(-0.02, 0.08, d);
  var base: f32;
  if (d > 0.0) {
    base = 150.0 * saturate(d * 10.0) + 1800.0 * d;
  } else {
    base = -150.0 * saturate(-d * 20.0) - 3800.0 * smoothstep(0.02, 0.55, -d) + 1500.0 * d;
  }
  let mountain = smoothstep(0.0, 0.3, d)
    * smoothstep(0.45, 1.0, 1.0 - abs(2.2 * held.mask.x))
    * smoothstep(-0.25, 0.25, held.mask.y);
  let hillNoise = held.mask.z;
  let hills = land * smoothstep(-0.1, 0.35, hillNoise);

  var ridges = vec2f(0.0);
  var slope = mat2x3f();
  if (holding()) {
    ridges = vec2f(held.mask.w);
    slope = mat2x3f(held.slope.xyz, held.slope.xyz);
  } else if (mountain > 0.0) {
    var weight = vec2f(1.0);
    var amplitude = RIDGE_AMPLITUDE;
    for (var i = RIDGE; i < DETAIL; i++) {
      let w = octaveWeights(tile.octaves[i].wavelength);
      var v = RIDGE_MEAN;
      if (w.x > 0.0) {
        if (i < RIDGE_SLOPED) {
          let n = noise_slope(i, p, tile.octaves[i].seed);
          v = max(1.0 - abs(2.0 * n.w), 0.0);
          let rise = mountain * amplitude * w * weight * -4.0 * v * land_turn(n.w);
          slope[0] += rise.x * n.xyz;
          slope[1] += rise.y * n.xyz;
        } else {
          v = max(1.0 - abs(2.0 * noise(i, p)), 0.0);
        }
        v *= v;
      }
      let s = mix(vec2f(RIDGE_MEAN), vec2f(v), w) * weight;
      ridges += amplitude * s;
      weight = saturate(s * 1.7);
      amplitude *= 0.5;
    }
  }

  if (!holding()) { held.mask.w = ridges.x; }

  let away = away_from_home(dir);
  let h0 = base + mountain * ridges;
  let raised = h0 * (1.0 - paint.calm) + paint.off;
  // A painted mountain is as rough as a natural one.
  let mount = max(mountain * (1.0 - paint.calm), smoothstep(vec2f(150.0), vec2f(1200.0), paint.off));
  let share = painted_share(paint);
  // Deep under the sea there are no biomes, and none of their cost.
  var air = Air(vec2f(0.0), vec2f(0.0), vec2f(0.0), 0.0);
  if (max(raised.x, raised.y) > -200.0) { air = climate_air(delta * body_RADIUS); }
  if (!holding()) {
    held.misc = vec4f(land_noise(15, 1u, p) + 0.3 * land_noise(13, 1u, p), land_noise(13, 2u, p), 0.0, 0.0);
  }
  let natural = weather(min(abs(dir.z), 1.0), raised, air.wet, air.warmth, air.patches);
  let weights = biome_weights(painted_weather(natural, raised, paint), raised, 0.0, away, paint);
  let ground = desert_ground(held.misc.xy, max(weights[biome_DESERT].x, weights[biome_DESERT].y), mount, share);
  let rough = 0.006 + 0.05 * hills + 0.09 * mount;
  // Biomes smooth or keep the ground only up to a couple of kilometres: the
  // larger shape of the land, which rivers follow, is the same under all.
  let fade = land_calm(mount) * smoothstep(vec2f(-200.0), vec2f(-100.0), raised);
  let softening = mix(vec2f(1.0), land_rough(weights, ground.playa), fade);
  // As in terrain.ts: painted biomes and climate must not sink dry land into the sea.
  let dressed = max(raised.x, raised.y) > -200.0
    && any(vec3<bool>(any(share > vec2f(0.0)), any(paint.temperature != vec2f(0.0)), any(paint.moisture != vec2f(0.0))));
  var plain = vec2f(1.0);
  var rock = vec2f(0.0);
  if (dressed) {
    var unpainted: Paint;
    let shares = biome_weights(natural, raised, 0.0, away, unpainted);
    let flats = desert_ground(held.misc.xy, max(shares[biome_DESERT].x, shares[biome_DESERT].y), mount, vec2f(0.0)).playa;
    plain = mix(vec2f(1.0), land_rough(shares, flats), fade);
    rock = shares[biome_ALPINE];
  }
  var detail = vec2f(0.0);
  var micro = vec2f(0.0);
  var plainDetail = vec2f(0.0);
  var plainMicro = vec2f(0.0);
  var tint = 0.0;
  var patches = vec3f(0.0);
  if (holding()) {
    detail = vec2f(held.slope.w);
    plainDetail = vec2f(held.misc.w);
    tint = held.misc.z;
  }
  // The sums after the last held octave: detail, unpainted detail and tint.
  // The held octaves are the longest, so they come first. Snapshots of the
  // sums, not sums of their own, leave the mesh's arithmetic as it was.
  var large = vec3f(0.0);
  for (var i = DETAIL; i < CLIMATE; i++) {
    let wavelength = tile.octaves[i].wavelength;
    let w = octaveWeights(wavelength);
    if (w.x <= 0.0) { break; }
    // Colour patches sharpen the finest octaves, which stay at the samples.
    let keep = wavelength > 16.0 && holds(wavelength);
    if (keep && holding()) { continue; }
    var n: f32;
    if (wavelength > 2048.0 && mount.x + mount.y > 0.0) {
      let g = noise_slope(i, p, tile.octaves[i].seed);
      n = g.w;
      let rise = 0.09 * mount * w * wavelength;
      slope[0] += rise.x * g.xyz;
      slope[1] += rise.y * g.xyz;
    } else {
      n = noise(i, p);
    }
    // Broken rock in the high mountains: low creases where the noise changes
    // sign, in place of rounded bumps.
    var shaped = vec2f(n);
    if (wavelength <= 128.0) { shaped = mix(shaped, vec2f(0.12 - 0.8 * abs(n)), weights[biome_ALPINE]); }
    var value = w * (relief_of(wavelength) * shaped);
    if (wavelength <= 2048.0) { value *= softening; }
    if (wavelength > 16.0) { detail += value; } else { micro += value; }
    if (dressed) {
      var bare = vec2f(n);
      if (wavelength <= 128.0) { bare = mix(bare, vec2f(0.12 - 0.8 * abs(n)), rock); }
      var unpainted = w * (relief_of(wavelength) * bare);
      if (wavelength <= 2048.0) { unpainted *= plain; }
      if (wavelength > 16.0) { plainDetail += unpainted; } else { plainMicro += unpainted; }
    }
    if (wavelength == 512.0 || wavelength == 32.0) { tint += w.x * n; }
    if (keep) { large = vec3f(detail.x, select(detail.x, plainDetail.x, dressed), tint); }
    // Thresholds sharpen colour patches, so they need twice the samples of relief.
    let seen = octaveWeights(0.5 * wavelength).x;
    if (wavelength == 16.0) { patches.x += 0.6 * seen * n; }
    if (wavelength == 8.0) { patches.y += 0.6 * seen * n; }
    if (wavelength == 4.0) { patches.x += seen * n; patches.z += seen * n; }
    if (wavelength == 2.0) { patches.y += seen * n; patches.x += 0.4 * seen * n; patches.z += seen * n; }
  }

  if (!holding()) {
    held.slope = vec4f(slope[0], large.x);
    held.misc.z = large.z;
    held.misc.w = large.y;
  }

  let flattened = smoothstep(0.004, 0.05, d) * (1.0 - smoothstep(0.35, 0.5, hillNoise));
  var h = h0 + rough * detail + max(rough, vec2f(0.08)) * micro;
  h = select(h, h + (25.0 + (h - 25.0) * 0.03 - h) * flattened, h < vec2f(25.0));
  h = h * (1.0 - paint.calm) + paint.off;
  if (dressed) {
    var dry = h0 + rough * plainDetail + max(rough, vec2f(0.08)) * plainMicro;
    dry = select(dry, dry + (25.0 + (dry - 25.0) * 0.03 - dry) * flattened, dry < vec2f(25.0));
    h = max(h, min(dry * (1.0 - paint.calm) + paint.off, vec2f(3.0)));
  }
  let alongU = normalize(tile.faceU - dir * dot(tile.faceU, dir));
  let alongV = normalize(tile.faceV - dir * dot(tile.faceV, dir));
  // Painted slopes count only where the ground is raised or lowered, as on the CPU.
  let shaped = smoothstep(vec2f(0.0), vec2f(50.0), abs(paint.off));
  let riseU = paint.riseU * shaped;
  let riseV = paint.riseV * shaped;
  land_slope = mat2x3f(slope[0] * (1.0 - paint.calm.x) + alongU * riseU.x + alongV * riseV.x,
    slope[1] * (1.0 - paint.calm.y) + alongU * riseU.y + alongV * riseV.y);
  let form = landforms(p, dir, h, weights, ground, mount, max(vec2f(away), share), share);
  if (!holding()) {
    held.mark = land_large.mark;
    held.rise.w = land_large.height.x;
  }
  h = mix(form.height, h, paint.calm);
  // Mountains are carved, the natural ones away from the start and every painted one.
  let dig = max(max(mountain * away * (1.0 - paint.calm), smoothstep(vec2f(150.0), vec2f(1200.0), paint.off) * (1.0 - paint.calm)),
    weights[biome_ALPINE] * (1.0 - paint.calm));
  land_gully = 0.0;
  if (dig.x + dig.y > 0.0) { h = max(h + land_carve(p, dir, dig), min(h, vec2f(3.0))); }
  h = select(h, 6000.0 + 3000.0 * tanh((h - 6000.0) / 3000.0), h > vec2f(6000.0));
  h = clamp(h, vec2f(${MIN_HEIGHT}), vec2f(${MAX_HEIGHT}));
  var stone = vec2f(0.0);
  for (var i = 0; i < 10; i++) {
    stone += weights[i].x * vec2f(STONE_HEIGHT[i], STONE_RIDGED[i]);
  }
  stone = max(stone, vec2f(MOUNTAIN_STONES, 1.0) * mount.x);
  // Until detail() or mesh() uses them, paving and water hold the stones.
  return Point(h.x, h.y, mountain * ridges.x / RIDGE_AMPLITUDE * (1.0 - paint.calm.x), tint, patches, mount.x, vec4f(0.0), 1.0, stone.x,
    land_gully, stone.y, form.mark * (1.0 - paint.calm.x),
    vec4f(air.wet.x, air.warmth.x, air.patches.x, air.breakup), vec2f(0.0), vec2f(0.0));
}

@compute @workgroup_size(8, 8)
fn heights(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= GRID || id.y >= GRID) { return; }
  spacings = vec2f(tile.spacing, tile.parentSpacing);
  let vertex = vec2f(id.xy) - 4.0;
  let delta = directionDelta(vertex);
  var point = terrain(delta, paint_at(id.y * GRID + id.x));
  kept[id.y * GRID + id.x] = held;
  if (shape[0] + shape[1] > 0.0) {
    // The parent height gets the same treatment at the parent's spacing, or levels would crack.
    let own = shape_height(delta * body_RADIUS, point.height, 0u, tile.spacing, tile.spacing);
    let parent = shape_height(delta * body_RADIUS, point.parentHeight, 1u, tile.parentSpacing, tile.parentSpacing);
    point.parentHeight = parent.height;
    point.height = own.height;
    point.blend = vec2f(own.blend, parent.blend);
    // None where a river, road or building shapes the ground.
    point.paving *= 1.0 - own.blend;
  }
  // What smoothing() gives where no feature blends; without features it is not run.
  point.smoothed = vec2f(point.height, point.parentHeight);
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

// The height texture: what the mesh is made of.
@compute @workgroup_size(8, 8)
fn mesh(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= TEXELS || id.y >= TEXELS) { return; }
  let g = id.xy + 2u;
  let height = grid[g.y * GRID + g.x].smoothed.x;

  // The parent has a vertex on every even texel. Elsewhere its mesh is linear
  // along a grid edge, or along the diagonal from (0,1) to (1,0).
  let odd = id.xy & vec2u(1u);
  var parent = grid[g.y * GRID + g.x].smoothed.y;
  if (tile.parentSpacing == tile.spacing) {
    parent = height; // root tiles have no parent
  } else if (odd.x == 1u && odd.y == 1u) {
    parent = 0.5 * (parentAt(g + vec2u(1u, 0u) - vec2u(0u, 1u)) + parentAt(g + vec2u(0u, 1u) - vec2u(1u, 0u)));
  } else if (odd.x == 1u) {
    parent = 0.5 * (parentAt(g - vec2u(1u, 0u)) + parentAt(g + vec2u(1u, 0u)));
  } else if (odd.y == 1u) {
    parent = 0.5 * (parentAt(g - vec2u(0u, 1u)) + parentAt(g + vec2u(0u, 1u)));
  }
  // No stones on the shore or under water.
  let stones = grid[g.y * GRID + g.x].paving * smoothstep(0.3, 1.0, height);
  textureStore(heightOut, id.xy, tile.slot, vec4f(height, parent, stones, grid[g.y * GRID + g.x].water));
}

// Cubic between b and c, weights from paint_cubic.
fn held_cubic(a: Held, b: Held, c: Held, d: Held, w: vec4f) -> Held {
  return Held(
    mat4x4f(a.warp, b.warp, c.warp, d.warp) * w,
    mat4x4f(a.mask, b.mask, c.mask, d.mask) * w,
    mat4x4f(a.slope, b.slope, c.slope, d.slope) * w,
    mat4x4f(a.air, b.air, c.air, d.air) * w,
    mat4x4f(a.misc, b.misc, c.misc, d.misc) * w,
    mat4x4f(a.mark, b.mark, c.mark, d.mark) * w,
    mat4x4f(a.rise, b.rise, c.rise, d.rise) * w,
  );
}

// The first half of the interpolation of `kept`, along u: with n = x + S - 3 for
// S = SPLIT, sample x of the detail grid lies (n % S) / S past column n / S + 3
// of the height grid.
@compute @workgroup_size(8, 8)
fn spreading(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= FINE_GRID || id.y >= ROWS) { return; }
  let n = id.x + u32(SPLIT) - 3u;
  let at = (id.y + 2u) * GRID + n / u32(SPLIT) + 2u;
  spread[id.y * FINE_GRID + id.x] = held_cubic(kept[at], kept[at + 1u], kept[at + 2u], kept[at + 3u],
    paint_cubic(f32(n % u32(SPLIT)) / SPLIT));
}

// Every octave and landform the detail grid can hold, for shading: the slow
// ones interpolated from the vertices, the rest evaluated here. The features
// shape it as they shape the mesh, and tint it with their edges this much finer.
@compute @workgroup_size(8, 8)
fn detail(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= FINE_GRID || id.y >= FINE_GRID) { return; }
  spacings = vec2f(tile.spacing / SPLIT);
  let vertex = (vec2f(id.xy) - 3.0) / SPLIT;
  let delta = directionDelta(vertex);
  if (holding()) {
    let n = id.y + u32(SPLIT) - 3u;
    let at = n / u32(SPLIT) * FINE_GRID + id.x;
    held = held_cubic(spread[at], spread[at + FINE_GRID], spread[at + 2u * FINE_GRID], spread[at + 3u * FINE_GRID],
      paint_cubic(f32(n % u32(SPLIT)) / SPLIT));
  }
  var point = terrain(delta, paint_between(vertex));
  point.paving = 0.0;
  point.water = 0.0;
  if (shape[0] + shape[1] > 0.0) {
    let own = shape_height(delta * body_RADIUS, point.height, 0u, tile.spacing, spacings.x);
    point.height = own.height;
    point.material = own.material;
    point.growth = own.growth;
    point.paving = own.paving;
    point.water = own.water;
  }
  grid[id.y * FINE_GRID + id.x] = point;
}

struct Climate {
  weather: Weather,
  breakup: f32, // noise down to 256 m, for ragged snow and rock lines
}

// The climate noise at a vertex, at both levels of detail; see weather().
struct Air {
  wet: vec2f,
  warmth: vec2f,
  patches: vec2f,
  breakup: f32,
}

const CLIMATE_GAIN = array<f32, 7>(0.7, 0.45, 0.36, 0.3, 0.22, 0.15, 0.1);

fn climate_air(local: vec3f) -> Air {
  var n = array<vec2f, 7>();
  var large = array<f32, 7>();
  var wet = vec2f(0.0);
  var largeWet = 0.0;
  for (var i = CLIMATE; i < CLIMATE_END; i++) {
    let wavelength = tile.octaves[i].wavelength;
    let w = octaveWeights(wavelength);
    let keep = holds(wavelength);
    if (w.x <= 0.0 || (keep && holding())) { continue; }
    let k = i - CLIMATE;
    n[k] = w * noise(i, local);
    wet += CLIMATE_GAIN[k] * n[k];
    // The held octaves come first.
    if (keep) {
      large[k] = n[k].x;
      largeWet = wet.x;
    }
  }
  var air = Air(wet, 5.0 * n[1] + 3.0 * (n[3] + n[5]), n[2] + n[4],
    n[2].x + 0.8 * n[3].x + 0.6 * n[4].x + 0.5 * n[5].x + 0.4 * n[6].x);
  if (holding()) {
    air.wet += held.air.x;
    air.warmth += held.air.y;
    air.patches += held.air.z;
    air.breakup += held.air.w;
  } else {
    held.air = vec4f(largeWet, 5.0 * large[1] + 3.0 * (large[3] + large[5]), large[2] + large[4],
      large[2] + 0.8 * large[3] + 0.6 * large[4] + 0.5 * large[5] + 0.4 * large[6]);
  }
  return air;
}

// The climate of a texel, from the noise its vertex kept.
fn climate(dir: vec3f, height: f32, air: vec4f, paint: Paint) -> Climate {
  let natural = weather(min(abs(dir.z), 1.0), vec2f(height), vec2f(air.x), vec2f(air.y), vec2f(air.z));
  return Climate(painted_weather(natural, vec2f(height), paint), air.w);
}

// The ground cover of the temperate forest, and of the start point.
fn temperate_ground(m: f32, temperature: f32, k: Climate, at: Point) -> vec3f {
  let height = at.height;
  let tint = at.tint;
  let desert = vec3f(0.42, 0.29, 0.15);
  let dryGrass = vec3f(0.23, 0.19, 0.07);
  let grass = vec3f(0.08, 0.145, 0.032);
  let tundra = vec3f(0.15, 0.13, 0.09);
  let soil = vec3f(0.17, 0.105, 0.055);
  let stone = vec3f(0.23, 0.215, 0.19);

  var color = mix(desert, vec3f(0.25, 0.13, 0.07), smoothstep(-0.15, 0.3, k.breakup + 0.5 * tint));
  color = mix(color, vec3f(0.22, 0.17, 0.12), smoothstep(500.0, 1800.0, height + 500.0 * k.breakup));
  color = mix(color, dryGrass, smoothstep(0.24, 0.38, m));
  color = mix(color, grass, smoothstep(0.38, 0.52, m));
  color = mix(color, tundra, 1.0 - smoothstep(-2.0, 7.0, temperature));
  color *= 1.0 + 0.22 * clamp(tint + 0.5 * k.breakup, -1.0, 1.0);

  // Ground seen from close by: bare soil where cover is thin, then stones.
  // Tufts of dry and lush growth a few metres across.
  let green = smoothstep(0.24, 0.45, m);
  color = mix(color, vec3f(0.21, 0.19, 0.05), 0.75 * green * smoothstep(-0.05, 0.25, at.patches.y - 0.5 * at.patches.z));
  let bare = smoothstep(0.05, 0.28, at.patches.x + 0.5 * (0.5 - m));
  color = mix(color, mix(soil, desert * 0.65, 1.0 - smoothstep(0.24, 0.42, m)), 0.8 * bare);
  return mix(color, stone, smoothstep(0.42, 0.56, at.patches.y + 0.15 * at.mountain));
}

// The bare ground of one biome.
fn biome_ground(biome: i32, m: f32, temperature: f32, k: Climate, at: Point) -> vec3f {
  let mark = at.mark;
  // Patches of a few hundred and of a few metres.
  let wide = clamp(2.0 * (at.tint + 0.5 * k.breakup), -1.0, 1.0);
  let fine = at.patches.x;
  let stony = smoothstep(0.3, 0.5, at.patches.y);
  switch biome {
    case 0 { // rainforest: deep green over red earth and litter
      var c = mix(vec3f(0.035, 0.085, 0.018), vec3f(0.07, 0.125, 0.022), saturate(0.5 + wide));
      c = mix(c, vec3f(0.11, 0.055, 0.022), smoothstep(0.08, 0.3, fine));
      return mix(c, vec3f(0.2, 0.075, 0.035), smoothstep(0.3, 0.5, at.patches.y));
    }
    case 1 { // savanna: golden grass over red soil, granite domes
      var c = mix(vec3f(0.29, 0.21, 0.07), vec3f(0.17, 0.16, 0.05), saturate(0.5 + wide));
      c = mix(c, vec3f(0.27, 0.1, 0.04), smoothstep(0.02, 0.25, fine - 0.2 * wide));
      let granite = mix(vec3f(0.17, 0.125, 0.1), vec3f(0.3, 0.23, 0.17), saturate(0.5 + 3.0 * at.patches.y));
      return mix(c, granite, mark.y);
    }
    case 2 { // desert: sands, varnished gravel, layered rock and salt
      let region = saturate(0.5 + 1.5 * k.breakup + at.tint);
      let gravel = mix(mix(vec3f(0.11, 0.065, 0.045), vec3f(0.23, 0.15, 0.085), region),
        vec3f(0.06, 0.047, 0.04), stony);
      let sand = mix(mix(vec3f(0.42, 0.16, 0.048), vec3f(0.45, 0.29, 0.11), saturate(0.5 + 2.0 * k.breakup)),
        vec3f(0.52, 0.41, 0.23), saturate(1.5 * k.breakup - 0.2));
      // Level strata: red sandstone, ochre shale and pale caps.
      let layer = at.height / 9.0 + 0.6 * at.tint;
      var strata = array<vec3f, 5>(vec3f(0.3, 0.095, 0.045), vec3f(0.42, 0.21, 0.08), vec3f(0.19, 0.06, 0.04),
        vec3f(0.48, 0.33, 0.19), vec3f(0.27, 0.13, 0.075));
      let at0 = (i32(floor(layer)) % 5 + 5) % 5;
      let rock = mix(strata[at0], strata[(at0 + 1) % 5], smoothstep(0.75, 1.0, fract(layer)));
      var c = mix(gravel, rock, mark.y);
      c = mix(c, sand, saturate(mark.x));
      let salt = mix(vec3f(0.55, 0.52, 0.45), vec3f(0.38, 0.3, 0.2), smoothstep(-0.1, 0.25, fine + 0.3 * wide));
      return mix(c, salt, mark.z);
    }
    case 3 { // shrubland: dry olive scrub over pale stony soil
      var c = mix(vec3f(0.13, 0.13, 0.05), vec3f(0.24, 0.19, 0.08), saturate(0.5 + wide));
      c = mix(c, vec3f(0.34, 0.22, 0.12), smoothstep(0.0, 0.22, fine));
      return mix(c, vec3f(0.3, 0.27, 0.22), stony);
    }
    case 4 { // steppe: straw and grey-green grass
      var c = mix(vec3f(0.31, 0.25, 0.1), vec3f(0.15, 0.16, 0.085), smoothstep(-0.6, 0.6, wide + at.patches.y));
      return mix(c, vec3f(0.14, 0.095, 0.055), smoothstep(0.12, 0.35, fine));
    }
    case 6 { // wetland: sedge, moss and black peat
      var c = mix(vec3f(0.14, 0.13, 0.04), vec3f(0.065, 0.12, 0.022), saturate(0.5 + 3.0 * fine));
      c = mix(c, vec3f(0.17, 0.075, 0.03), smoothstep(0.15, 0.35, at.patches.y));
      return mix(c, vec3f(0.035, 0.026, 0.017), max(smoothstep(0.1, 0.35, -at.patches.y), 1.0 - smoothstep(0.1, 0.9, at.height)));
    }
    case 7 { // boreal forest: moss, needle litter, dark peat and smoothed bedrock
      var c = mix(vec3f(0.05, 0.075, 0.028), vec3f(0.095, 0.105, 0.045), saturate(0.5 + 2.0 * fine));
      c = mix(c, vec3f(0.078, 0.055, 0.033), smoothstep(0.05, 0.3, at.patches.y));
      c = mix(c, vec3f(0.036, 0.029, 0.02), smoothstep(0.1, 0.35, -at.patches.y - fine));
      let granite = mix(vec3f(0.17, 0.16, 0.15), vec3f(0.27, 0.235, 0.21), saturate(0.5 + wide));
      return mix(c, granite, mark.y * smoothstep(-0.15, 0.2, -fine - 0.5 * at.patches.y));
    }
    case 8 { // tundra: brown and ochre tussocks, grey-green sedge, wet polygon troughs
      var c = mix(vec3f(0.17, 0.128, 0.072), vec3f(0.24, 0.182, 0.08), saturate(0.5 + wide));
      c = mix(c, vec3f(0.15, 0.162, 0.11), 0.7 * smoothstep(-0.1, 0.35, fine));
      // Troughs hold water and darker growth.
      c = mix(c, vec3f(0.06, 0.055, 0.034), mark.z);
      let snow = smoothstep(0.3, 0.55, at.tint - 0.6 * k.breakup + 0.3 * fine - (temperature + 10.0) * 0.08);
      return mix(c, vec3f(0.74, 0.76, 0.8), snow);
    }
    case 9 { // alpine: gravel and thin soil, broken rock, turf where it is mild
      // Regions, not the 32 m noise in the tint, which reads as spots on a slope.
      let region = clamp(k.breakup, -1.0, 1.0);
      var c = mix(vec3f(0.12, 0.113, 0.102), vec3f(0.07, 0.054, 0.037), smoothstep(-0.1, 0.15, fine + 0.2 * region));
      c = mix(c, vec3f(0.045, 0.066, 0.02), smoothstep(-0.1, 0.15, 0.3 * region - fine) * smoothstep(-4.0, 4.0, temperature));
      c = mix(c, vec3f(0.038, 0.037, 0.038), smoothstep(0.02, 0.14, at.patches.y));
      return mix(c, vec3f(0.19, 0.18, 0.165), smoothstep(0.14, 0.28, -at.patches.y));
    }
    default {
      return temperate_ground(m, temperature, k, at);
    }
  }
}

// `shares` are the biome weights; `aspect` is how far the ground leans
// towards the nearer pole, away from the sun. `lie` is the slope across a mesh
// quad, which snow goes by.
fn surface(k: Climate, at: Point, slope: f32, lie: f32, aspect: f32, shares: array<vec2f, 10>) -> vec4f {
  let height = at.height;
  let tint = at.tint;
  let temperature = k.weather.temperature.x;
  let rock = mix(vec3f(0.10, 0.09, 0.082), vec3f(0.24, 0.19, 0.145), saturate(0.5 + tint + 0.6 * k.breakup));
  let soil = vec3f(0.17, 0.105, 0.055);
  let stone = vec3f(0.23, 0.215, 0.19);
  let snow = vec3f(0.74, 0.76, 0.80);
  let beach = vec3f(0.46, 0.37, 0.22);

  let m = k.weather.moisture.x + 0.05 * tint;
  var color = vec3f(0.0);
  for (var i = 0; i < 10; i++) {
    if (shares[i].x > 0.001) {
      color += shares[i].x * biome_ground(i, m, temperature, k, at);
    }
  }
  let grain = at.patches.z * (1.0 - 0.8 * shares[biome_DESERT].x * saturate(at.mark.x + at.mark.z));
  color *= 1.0 + 0.8 * clamp(grain, -0.7, 0.8);

  let wetland = shares[biome_WETLAND].x;
  color = mix(color, beach, (1.0 - smoothstep(2.0, 6.0, height + 2.0 * tint)) * smoothstep(-2.0, 6.0, temperature)
    * (1.0 - wetland));

  // Crests show rock even where the tile is too coarse to resolve their slopes.
  let craggy = smoothstep(0.25, 0.7, at.crest + 0.25 * k.breakup + 0.1 * tint);
  // Green mountains stay green on all but their walls.
  let alpine = shares[biome_ALPINE].x;
  let steep = smoothstep(0.07, 0.2, slope + 0.03 * k.breakup - 0.12 * shares[biome_RAINFOREST].x);
  // Desert rock keeps its strata, and slip faces stay sand.
  let layered = saturate(at.mark.x + at.mark.y) * shares[biome_DESERT].x;
  color = mix(color, rock, max(steep, 0.9 * craggy * (1.0 - shares[biome_RAINFOREST].x)) * (1.0 - layered) * (1.0 - alpine));
  // High mountains: green valley floors, and dark rock on the faces, ridges and
  // headwalls. `slope` is one less the cosine: 0.13 is 30 degrees, 0.23 is 40.
  // Coarse tiles flatten slopes, so the faces begin a little below that.
  let floor_ = select(at.mark.x, 0.0, shares[biome_DESERT].x > 0.0) * (1.0 - smoothstep(0.03, 0.08, slope));
  color = mix(color, vec3f(0.06, 0.11, 0.025) * (1.0 + 0.6 * clamp(at.patches.x, -0.5, 0.5)), floor_);
  let face = max(smoothstep(0.12, 0.21, slope + 0.03 * k.breakup), at.mark.y * (1.0 - shares[biome_DESERT].x)) * alpine;
  // Faces show their beds: warped layers by height, each fading out before the
  // tile is too coarse to draw it.
  // Uneven in thickness, and clearer in some places than in others.
  let bed = height / 70.0 + 1.3 * k.breakup + 0.3 * sin(height / 31.0);
  let beds = sin(6.283 * bed) * octaveWeights(96.0).x + 0.7 * sin(17.0 * bed + 1.3) * octaveWeights(40.0).x;
  let cliff = mix(vec3f(0.028, 0.026, 0.026), vec3f(0.085, 0.07, 0.058),
    saturate(0.5 + 0.16 * beds * saturate(0.7 - k.breakup) + 0.5 * k.breakup));
  color = mix(color, cliff * (1.0 + 0.4 * clamp(at.patches.x, -0.6, 0.6)), face);
  // Loose rock rests at about 35 degrees: pale fans and streaks in the chutes
  // below the steeper, bare rock.
  let chute = smoothstep(0.0, 0.09, -at.gully * (1.0 + at.patches.y));
  let repose = smoothstep(0.07, 0.11, slope + 0.02 * at.patches.y) * (1.0 - smoothstep(0.19, 0.26, slope));
  let scree = chute * repose * (1.0 - floor_) * max(alpine, at.mountain * (1.0 - shares[biome_DESERT].x - shares[biome_RAINFOREST].x));
  color = mix(color, vec3f(0.19, 0.17, 0.145) * (1.0 + 0.8 * clamp(at.patches.y - at.patches.x, -0.6, 0.6)), 0.8 * scree);
  // Yards and fields lie over the natural ground, under snow.
  color = color * (1.0 - plotted.a) + plotted.rgb;

  // Steep faces shed snow; crests are windier and colder than the valleys.
  // Tundra thaws in summer where other ground that cold would keep its snow.
  // In high mountains snow lies by height and by the side a slope faces, and the
  // tint's 32 m noise would break its line into spots. It blows off the ribs and
  // lies on in the chutes.
  let cold = temperature + 4.0 * k.breakup + 2.0 * tint * (1.0 - 0.7 * alpine) - 3.0 * at.crest + 7.0 * shares[biome_TUNDRA].x
    - 9.0 * aspect * alpine + 14.0 * at.gully;
  let snowy = (1.0 - smoothstep(mix(-12.0, -11.0, alpine), mix(-5.0, -2.0, alpine), cold + 0.5 * alpine * at.patches.x))
    * (1.0 - smoothstep(0.08, mix(0.3, 0.19, alpine), lie + 0.05 * k.breakup))
    * (1.0 - 0.85 * max(smoothstep(0.11, 0.19, lie + 0.03 * k.breakup), at.mark.y * (1.0 - shares[biome_DESERT].x)) * alpine)
    * (1.0 - floor_);
  color = mix(color, snow, snowy);
  var roughness = mix(0.92, 0.55, snowy);
  // Ponds in hollows: still, dark water. Where snow lies they are frozen under it.
  let pond = at.mark.w * (1.0 - snowy) * (1.0 - plotted.a);
  color = mix(color, vec3f(0.018, 0.035, 0.035), pond);
  roughness = mix(roughness, 0.08, pond);
  if (height < 0.0) {
    color = mix(beach * 0.7, vec3f(0.09, 0.085, 0.07), smoothstep(5.0, 200.0, -height));
    color = mix(color, vec3f(0.05, 0.036, 0.018), wetland);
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
  // The average of the near mesh of src/roads, whose colour is packed as the
  // bytes of its square roots.
  let packed = u32(at.paving);
  let root = vec3f(vec3u(packed, packed >> 8u, packed >> 16u) & vec3u(255u)) / 255.0;
  // Tiles this fine lie where src/roads draws its mesh, whose edges the tint,
  // as wide as the curve, would not follow.
  color = mix(color, vec4f(root * root * grain, 0.8), select(0.0, m.z, tile.spacing > 2.0));
  return mix(color, vec4f(0.025, 0.055, 0.06, 0.25), m.w);
}

// The normal of the displaced sphere through the detail samples `reach` to each
// side of `g`, or as far as the grid goes.
fn detail_normal(g: vec2u, reach: u32, dir: vec3f) -> vec3f {
  let low = g - min(g, vec2u(reach));
  let high = min(g + vec2u(reach), vec2u(FINE_GRID - 1u));
  let at = (vec2f(g) - 3.0) / SPLIT;
  let first = (vec2f(low) - 3.0) / SPLIT;
  let last = (vec2f(high) - 3.0) / SPLIT;
  let deltaU = directionDelta(vec2f(last.x, at.y)) - directionDelta(vec2f(first.x, at.y));
  let deltaV = directionDelta(vec2f(at.x, last.y)) - directionDelta(vec2f(at.x, first.y));
  let e = grid[g.y * FINE_GRID + high.x].height;
  let w = grid[g.y * FINE_GRID + low.x].height;
  let n = grid[high.y * FINE_GRID + g.x].height;
  let s = grid[low.y * FINE_GRID + g.x].height;
  let du = deltaU * (body_RADIUS + 0.5 * (e + w)) + dir * (e - w);
  let dv = deltaV * (body_RADIUS + 0.5 * (n + s)) + dir * (n - s);
  return normalize(cross(du, dv));
}

@compute @workgroup_size(8, 8)
fn shade(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= FINE_TEXELS || id.y >= FINE_TEXELS) { return; }
  spacings = vec2f(tile.spacing / SPLIT);
  let g = id.xy + 1u;
  let here = grid[g.y * FINE_GRID + g.x];
  let vertex = (vec2f(id.xy) - 2.0) / SPLIT;
  let delta = directionDelta(vertex);
  let dir = tile.center / tile.centerLength + delta;
  let normal = detail_normal(g, 1u, dir);
  // Snow goes by the slope across a mesh quad: it fills smaller bumps, and lies
  // in an even line along a crest.
  let broad = detail_normal(g, u32(SPLIT), dir);

  let paint = paint_between(vertex);
  let k = climate(dir, here.height, here.air, paint);
  let steepness = clamp(dot(normal, dir), 0.1, 1.0);
  let rise = sqrt(max(1.0 - steepness * steepness, 0.0)) / steepness;
  let shares = biome_weights(k.weather, vec2f(here.height), rise, away_from_home(dir), paint);
  let aspect = dot(broad, land_north(dir)) * select(-1.0, 1.0, dir.z >= 0.0);
  let plot = shape_plots(delta * body_RADIUS, spacings.x, 0.1 * clamp(2.0 * here.tint, -1.0, 1.0), clamp(here.patches.z, -0.6, 0.6));
  plotted = plot.color;
  let albedo = features_surface(surface(k, here, 1.0 - dot(normal, dir), 1.0 - dot(broad, dir), aspect, shares), here);

  textureStore(albedoOut, id.xy, tile.slot, albedo);

  var cover = forest_cover(dir, shares, here.height, rise, k.weather.temperature.x,
    octaveWeights(forest_STAND).x, octaveWeights(forest_GROVE).x, vec2f(paint.trees.x, paint.treeShare.x));
  let stand = cover.a; // the stand's average, before single crowns
  cover = forest_discs(cover, vertex, dir, shares, here.height, rise, k.weather.temperature.x, vec2f(paint.trees.x, paint.treeShare.x));
  // Coarse tiles flatten mountains; the crest measure still knows where rock is.
  let craggy = smoothstep(0.25, 0.7, here.crest);
  cover.a *= 1.0 - 0.9 * craggy * (1.0 - octaveWeights(2000.0).x);
  let m = here.material;
  // No trees stand in fields; yards keep what their town's clearing leaves.
  let growth = here.growth * (1.0 - plot.field);
  cover.a *= growth * (1.0 - saturate(max(max(m.x, m.y), max(m.z, m.w))));
  cover.a *= 1.0 - here.mark.w;
  // As src/plants: hardly anything grows on loose dune sand.
  cover.a *= 1.0 - 0.97 * shares[biome_DESERT].x * smoothstep(0.3, 0.75, here.mark.x) * (1.0 - paint.trees.x);
  // For the detail close up: above or below one half sand or gravel, and
  // cracked ground or litter and moss.
  let desert = shares[biome_DESERT].x;
  let dry = saturate(1.0 - max(max(m.x, m.z), here.mark.w)) * select(0.0, 1.0, here.height > 0.0) * (1.0 - plot.color.a);
  let sand = desert * saturate(here.mark.x - here.mark.z) * dry;
  let cracked = desert * here.mark.z + shares[biome_TUNDRA].x * 0.2 * here.mark.z;
  let organic = shares[biome_RAINFOREST].x + shares[biome_TEMPERATE].x * saturate(stand * 2.0) + 0.6 * shares[biome_BOREAL].x
    + shares[biome_WETLAND].x;
  // Cobbled ground is written as full gravel and full cracked ground, which
  // nature never has together: gravel is alpine, cracks desert and tundra.
  // Close up src/terrain lays stones there.
  let loose = mix(sand - shares[biome_ALPINE].x * dry, -1.0, plot.paved);
  let crust = mix((cracked - organic) * dry, 1.0, plot.paved);
  // The crown tint, four times over for precision: red with the normal, green
  // with the cover. Tiles too coarse for the detail close up hold its blue instead.
  let last = select(0.5 + 0.5 * crust, 4.0 * cover.b, spacings.x > 0.7);
  // The share under inland water is kept below zero in the tint's channel: no
  // crowns stand there to be tinted. Dry ground cleared of them holds zero, so
  // that filtering gives the share right up to the bank.
  let tinted = select(4.0 * cover.r, 0.0, growth <= 0.0);
  textureStore(normalOut, id.xy, tile.slot, vec4f(normal, select(tinted, -here.water, here.water > 0.0)));
  textureStore(coverOut, id.xy, tile.slot, vec4f(cover.a, 4.0 * cover.g, 0.5 + 0.5 * loose, last));
}
