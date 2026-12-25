// The landforms of each biome, mirrored by landforms.ts for the CPU. `p` is the
// warped position in metres relative to the tile centre. Every landform fades
// out, at both levels of detail, before it gets too small for the samples.

struct Form {
  height: vec2f,
  // Shares of a texel: x sand, y bare rock, z cracked ground, w water.
  mark: vec4f,
}

// Noise with a wavelength of 2^e metres.
fn land_noise(e: i32, salt: u32, p: vec3f) -> f32 {
  let i = DETAIL + 15 - e;
  return noise_seeded(i, p, tile.octaves[i].seed ^ (salt * 0x9e3779b1u));
}

fn land_fade(metres: f32) -> vec2f {
  return octaveWeights(metres);
}

struct Cell {
  v: vec3f,   // from the nearest point, metres
  d: vec2f,   // distance to it and to the next, in cells
  r: vec2f,   // two random numbers of the nearest
}

// One jittered point in every lattice cell of 2^e metres. Features no larger
// than a quarter cell around them never overlap.
fn land_cells(e: i32, salt: u32, p: vec3f) -> Cell {
  let i = DETAIL + 15 - e;
  let seed = tile.octaves[i].seed ^ (salt * 0x9e3779b1u);
  let q = tile.octaves[i].frac + p / tile.octaves[i].wavelength;
  let base = floor(q - 0.5);
  let cell = tile.octaves[i].cell + vec3i(base);
  let f = q - base;
  var d = vec2f(1e9);
  var v = vec3f(0.0);
  var nearest = cell;
  for (var c = 0u; c < 8u; c++) {
    let o = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
    let at = cell + vec3i(o);
    let h = hash(at, seed);
    let jitter = vec3f(vec3u(h & 1023u, (h >> 10u) & 1023u, (h >> 20u) & 1023u)) / 1023.0 - 0.5;
    let to = f - vec3f(o) - 0.5 - 0.5 * jitter;
    let l = dot(to, to);
    if (l < d.x) {
      d = vec2f(l, d.x);
      v = to;
      nearest = at;
    } else if (l < d.y) {
      d.y = l;
    }
  }
  let r = hash(nearest, seed ^ 0x5bu);
  return Cell(v * tile.octaves[i].wavelength, sqrt(d), vec2f(f32(r & 65535u), f32(r >> 16u)) / 65535.0);
}

fn land_ridge(n: f32) -> f32 {
  return max(1.0 - abs(2.0 * n), 0.0);
}

// The sign of a noise, passing through 0 so that slopes turn without a jump.
fn land_turn(n: f32) -> f32 {
  return clamp(12.0 * n, -1.0, 1.0);
}

// The ground's rise per metre at both levels, which gullies run down.
var<private> land_slope: mat2x3f;
// Where the vertex lies among its gullies: above 0 on a rib, below in a chute.
var<private> land_gully: f32;

// Waves of period 1 between -1 and 1, near enough to cosines and the same on the CPU.
fn land_wave(x: vec4f) -> vec4f {
  let a = abs(2.0 * fract(x) - 1.0);
  return a * a * (6.0 - 4.0 * a) - 1.0;
}

// Depth of a gully per metre between it and the next.
const GULLY_DEPTH = 0.1;

// Gullies that run down the slope and branch, from 2 km apart to 64 m: stripes
// across the slope with sharp crests and rounded floors, blended from a random
// phase at each lattice corner. Each octave adds its own slope, which the next
// one follows. Flat ground, and so valley floors, stays as it is. `amount` is 1
// on mountains.
fn land_carve(p: vec3f, dir: vec3f, amount: vec2f) -> vec2f {
  var own = land_slope[0];
  var par = land_slope[1];
  let depth = GULLY_DEPTH * amount * smoothstep(vec2f(0.08), vec2f(0.5), vec2f(length(own), length(par)));
  var height = vec2f(0.0);
  if (depth.x + depth.y <= 0.0) { return height; }
  for (var e = 11; e >= 6; e--) {
    let i = DETAIL + 15 - e;
    let wavelength = tile.octaves[i].wavelength;
    let fade = land_fade(wavelength);
    if (fade.x <= 0.0) { break; }
    var side0 = cross(dir, own);
    var side1 = cross(dir, par);
    // Shorter than 1 where the ground is nearly level, or the stripes would
    // swing round wherever one octave's slope cancels another's.
    side0 *= inverseSqrt(dot(side0, side0) + 0.04);
    side1 *= inverseSqrt(dot(side1, side1) + 0.04);
    let seed = tile.octaves[i].seed ^ (31u * 0x9e3779b1u);
    let q = tile.octaves[i].frac + p / wavelength;
    let base = floor(q);
    let cell = tile.octaves[i].cell + vec3i(base);
    let f = q - base;
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    var sum = vec4f(0.0); // along and across the wave, at both levels
    for (var c = 0u; c < 8u; c++) {
      let o = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
      let d = f - vec3f(o);
      let phase = f32(hash(cell + vec3i(o), seed) & 1023u) / 1024.0;
      let a = phase + dot(d, side0);
      let b = phase + dot(d, side1);
      let w = select(1.0 - u, u, o == vec3u(1u));
      sum += w.x * w.y * w.z * land_wave(vec4f(a, a - 0.25, b, b - 0.25));
    }
    let m = 1.0 / max(vec2f(length(sum.xy), length(sum.zw)), vec2f(0.5));
    let profile = fade * (0.66 - sqrt((1.1 - sum.xz * m) * 0.5));
    land_gully += select(0.0, profile.x / 6.0, depth.x > 0.0);
    height += depth * wavelength * profile;
    let turned = 3.14159265 * fade * depth * sum.yw * m;
    own -= side0 * turned.x;
    par -= side1 * turned.y;
  }
  return height;
}

// Hills between valley floors at 0. The floors are the zero lines of two noise
// fields, which cross and so join up: rivers are routed over this ground, so
// relief is only ever added above the base, never cut into it, or water would
// be trapped. `floor_` sets how wide the floors are.
fn land_hills(e: i32, salt: u32, floor_: f32, p: vec3f) -> f32 {
  return smoothstep(floor_, 0.55, min(abs(2.0 * land_noise(e, salt, p)), abs(2.0 * land_noise(e, salt + 40u, p))));
}

// 1 on plains, 0 in mountains, where the plains' landforms have no place.
// Painted mountains differ between a vertex's level and its parent's.
fn land_calm(mountain: vec2f) -> vec2f {
  return 1.0 - smoothstep(vec2f(0.02), vec2f(0.25), mountain);
}

struct Desert {
  erg: vec2f,   // sand seas
  playa: vec2f, // salt flats
}

// Painted desert leans towards sand. `n` holds the noises of the sand seas and
// of the salt flats.
fn desert_ground(n: vec2f, w: f32, mountain: vec2f, painted: vec2f) -> Desert {
  if (w <= 0.0) { return Desert(vec2f(0.0), vec2f(0.0)); }
  let erg = smoothstep(vec2f(-0.05), vec2f(0.12), n.x + 0.15 * painted) * land_calm(mountain);
  return Desert(erg, smoothstep(0.27, 0.34, n.y) * (1.0 - erg) * land_calm(mountain));
}

// The factor on the planet's general hilliness.
fn land_rough(w: array<vec2f, 10>, playa: vec2f) -> vec2f {
  var factor = array<f32, 10>(0.7, 0.25, 0.25, 0.9, 0.3, 1.0, 0.05, 0.35, 0.12, 1.0);
  var rough = vec2f(1.0);
  for (var i = 0; i < 10; i++) {
    rough += w[i] * (factor[i] - 1.0);
  }
  return rough - w[biome_DESERT] * factor[biome_DESERT] * 0.95 * playa;
}

// A dune `tall` metres high, 256 m from crest to crest: a gentle windward side,
// then a slip face at 34 degrees. `u` counts crests downwind.
fn land_dune(u: f32, tall: f32) -> f32 {
  let f = fract(u);
  let slip = max(1.48 * tall / 256.0, 0.01);
  if (f >= 1.0 - slip) { return tall * (1.0 - f) / slip; }
  let x = f / (1.0 - slip);
  return tall * (0.6 * x * x * (3.0 - 2.0 * x) + 0.4 * x);
}

// The part of `v` along the ground.
fn land_flat(v: vec3f, dir: vec3f) -> vec3f {
  return v - dir * dot(v, dir);
}

fn land_north(dir: vec3f) -> vec3f {
  let north = vec3f(0.0, 0.0, 1.0) - dir * dir.z;
  return north / max(length(north), 1e-6);
}

// Features measured along the ground fade where the next point becomes the
// nearest, so that they keep their size wherever their point lies in depth.
fn land_within(c: Cell) -> f32 {
  return smoothstep(0.0, 0.12, c.d.y - c.d.x);
}

// A crescent dune, 100 to 190 m wide: a windward slope, a slip face in its
// hollow lee, and two horns running ahead downwind.
fn land_barchan(p: vec3f, dir: vec3f) -> f32 {
  let c = land_cells(9, 6u, p);
  if (c.r.x >= 0.85) { return 0.0; }
  let width = 50.0 + 45.0 * c.r.y;
  let v = land_flat(c.v, dir);
  // The wind blows towards the equator.
  let downwind = land_north(dir) * -select(-1.0, 1.0, dir.z >= 0.0);
  let x = dot(v, downwind);
  let q = length(v - downwind * x) / width;
  if (q >= 1.0) { return 0.0; }
  let tall = 0.13 * width * (1.0 - q * q);
  let crest = width * (1.1 * q * q - 0.3);
  if (x > crest) { return max(tall - (x - crest) / 1.48, 0.0) * land_within(c); }
  let u = saturate(1.0 - (crest - x) / (7.0 * tall + 0.01));
  return tall * u * u * (3.0 - 2.0 * u) * land_within(c);
}

// A star dune, up to 80 m high, with three sharp arms.
fn land_star(p: vec3f, dir: vec3f) -> f32 {
  let c = land_cells(11, 7u, p);
  let v = land_flat(c.v, dir);
  let east = cross(land_north(dir), dir);
  let angle = atan2(dot(v, land_north(dir)), dot(v, east)) + 6.28 * c.r.x;
  let radius = 512.0 * (0.6 + 0.25 * c.r.y);
  let arm = radius * (0.3 + 0.7 * pow(abs(cos(1.5 * angle)), 4.0));
  let s = length(v) / arm;
  if (s >= 1.0) { return 0.0; }
  return 0.18 * radius * pow(1.0 - s, 1.5) * land_within(c);
}

// Sand seas of transverse, crescent and star dunes; mesas and buttes with two
// cliffs over talus, dry washes, gravel plains and salt flats.
fn land_desert(p: vec3f, dir: vec3f, ground: Desert, mountain: vec2f) -> Form {
  var h = vec2f(0.0);
  var mark = vec4f(0.0, 0.0, ground.playa.x, 0.0);
  let erg = ground.erg;
  if (erg.x + erg.y > 0.0) {
    mark.x = erg.x;
    let fade = land_fade(100.0);
    if (fade.x > 0.0) {
      let kind = land_noise(14, 3u, p);
      let transverse = 1.0 - smoothstep(-0.12, -0.04, kind);
      let star = smoothstep(0.1, 0.18, kind);
      let barchan = 1.0 - transverse - star;
      // The wind blows towards the equator, and crests run east to west.
      let windward = smoothstep(0.04, 0.1, abs(dir.z));
      let lattice = DETAIL + 15 - 8;
      let u = -select(-1.0, 1.0, dir.z >= 0.0) * (p.z / 256.0 + tile.octaves[lattice].frac.z)
        + 1.6 * land_noise(11, 4u, p) + 0.25 * land_noise(8, 4u, p);
      var dunes = 0.0;
      // Gravel shows through where the sand lies thin, between the dunes.
      var bare = 0.0;
      if (transverse > 0.0) {
        let tall = 10.0 + 14.0 * smoothstep(-0.2, 0.2, land_noise(10, 5u, p));
        let dune = land_dune(u, tall);
        dunes += transverse * windward * dune;
        bare += transverse * (1.0 - smoothstep(0.1 * tall, 0.45 * tall, dune));
      }
      if (barchan > 0.0) {
        let dune = land_barchan(p, dir);
        dunes += barchan * windward * dune;
        bare += barchan * (1.0 - smoothstep(0.0, 1.5, dune));
      }
      if (star > 0.0) {
        let dune = land_star(p, dir);
        dunes += star * dune;
        bare += star * (1.0 - smoothstep(0.0, 6.0, dune));
      }
      h += erg * dunes * fade;
      mark.x *= 1.0 - 0.95 * bare * windward * fade.x;
    }
  }
  let hard = (1.0 - erg) * (1.0 - ground.playa) * land_calm(mountain);
  if (hard.x + hard.y > 0.0) {
    let region = smoothstep(-0.02, 0.12, land_noise(14, 8u, p)) * hard;
    var rock = vec2f(0.0);
    if (region.x + region.y > 0.0) {
      let m = land_noise(11, 9u, p) + 0.35 * land_noise(9, 9u, p);
      rock = region * smoothstep(0.1, 0.24, m);
      let mesa = 14.0 * saturate((m - 0.08) / 0.14) + 42.0 * saturate((m - 0.22) / 0.03)
        + 10.0 * saturate((m - 0.25) / 0.17) + 34.0 * saturate((m - 0.42) / 0.03);
      h += region * mesa * land_fade(200.0);
      mark.y = rock.x;
    }
    let wash = abs(land_noise(11, 10u, p) + 0.3 * land_noise(8, 10u, p));
    let bed = (1.0 - smoothstep(0.02, 0.045, wash)) * hard * (1.0 - rock);
    h -= 4.0 * bed * land_fade(64.0);
    mark.x += 0.7 * bed.x;
  }
  return Form(h, mark);
}

// Isolated domes of bare rock, up to 215 m high and 1 km across.
fn land_savanna(p: vec3f, mountain: vec2f) -> Form {
  let c = land_cells(11, 11u, p);
  if (c.r.x >= 0.22) { return Form(vec2f(0.0), vec4f(0.0)); }
  let radius = 512.0 * (0.45 + 0.55 * c.r.y);
  let s = c.d.x * 2048.0 / radius;
  if (s >= 1.0) { return Form(vec2f(0.0), vec4f(0.0)); }
  var dome = 0.42 * radius * (1.0 - smoothstep(0.55, 1.0, s)) * (1.0 - 0.3 * s * s);
  dome *= 1.0 + 0.12 * land_noise(6, 11u, p);
  let domes = dome * land_calm(mountain);
  return Form(domes * land_fade(200.0), vec4f(0.0, smoothstep(3.0, 30.0, domes.x), 0.0, 0.0));
}

// Sharp crests between U-shaped troughs and narrower side valleys, bitten by
// bowl-shaped cirques under dark headwalls. The ground rises from the valley
// floors, the zero lines of two noises, to crests where both are equally far.
// Marks x: valley floor, y: bare rock.
fn land_alpine(p: vec3f, share: vec2f) -> Form {
  let trough = smoothstep(0.05, 0.22, abs(land_noise(13, 17u, p)));
  if (trough <= 0.0) { return Form(vec2f(0.0), vec4f(1.0, 0.0, 0.0, 0.0) * land_fade(300.0).x); }
  let i = DETAIL + 15 - 12;
  let na = noise_slope(i, p, tile.octaves[i].seed ^ (18u * 0x9e3779b1u));
  let nb = noise_slope(i, p, tile.octaves[i].seed ^ (58u * 0x9e3779b1u));
  let a = abs(2.0 * na.w);
  let b = abs(2.0 * nb.w);
  let low = max(min(a, b) - 0.02, 0.0);
  let side = 1.6 * low * low / (low + 0.1);
  let first = saturate(0.5 + 6.0 * (b - a));
  let rise = trough * 480.0 * (1.6 * low * (low + 0.2) / ((low + 0.1) * (low + 0.1))) * 2.0
    * (first * land_turn(na.w) * na.xyz + (1.0 - first) * land_turn(nb.w) * nb.xyz);
  let steep = share * land_fade(2048.0);
  land_slope[0] += steep.x * rise;
  land_slope[1] += steep.y * rise;
  // Kept without the share, which the mesh's arithmetic must not depend on.
  if (!holding() && holds(LAND_ALPINE)) { held.rise = vec4f(rise, held.rise.w); }
  let crest = land_ridge(land_noise(10, 18u, p));
  let mass = trough * (480.0 * side * land_fade(2048.0) + 140.0 * crest * crest * side * land_fade(512.0));
  let c = land_cells(11, 19u, p);
  var bowl = 0.0;
  var rock = smoothstep(0.35, 0.7, side) * smoothstep(0.5, 0.9, crest);
  if (c.r.x < 0.6) {
    let s = c.d.x * 2048.0 / 500.0;
    bowl = 1.0 - smoothstep(0.45, 1.0, s);
    rock = max(rock * (1.0 - bowl), smoothstep(0.4, 0.6, s) * (1.0 - smoothstep(0.85, 1.05, s)) * side);
  }
  let h = mass - min(0.7 * mass, vec2f(90.0)) * bowl;
  return Form(h, vec4f(1.0 - smoothstep(0.0, 0.25, trough), rock * trough, 0.0, 0.0) * land_fade(300.0).x);
}

// Drumlins drawn out north to south, about 1000 by 250 m, and lake hollows of
// all sizes in smoothed bedrock.
fn land_boreal(p: vec3f, dir: vec3f, mountain: vec2f) -> Form {
  var h = vec2f(0.0);
  var mark = vec4f(0.0);
  let north = land_north(dir);
  let c = land_cells(10, 20u, p);
  if (c.r.x < 0.7) {
    let v = land_flat(c.v, dir);
    let s = length(v - north * (0.75 * dot(v, north))) / 125.0;
    if (s < 1.0) { h += 30.0 * pow(1.0 - s * s, 2.0) * land_within(c) * land_fade(200.0); }
  }
  let lake = land_cells(10, 21u, p);
  let level = 1.0 - smoothstep(vec2f(0.0), vec2f(0.3), mountain);
  if (lake.r.x < 0.8 && level.x + level.y > 0.0) {
    // Drawn out along the ice flow, with bays and headlands.
    let flat_ = land_flat(lake.v, dir);
    let v = flat_ - north * (0.45 * dot(flat_, north));
    let s = length(v) / (35.0 + 215.0 * lake.r.y * lake.r.y) + 1.1 * land_noise(8, 22u, p) + 0.55 * land_noise(6, 22u, p)
      + 4.0 * (1.0 - land_within(lake));
    h -= 5.0 * (1.0 - smoothstep(0.65, 1.05, s)) * level * land_fade(128.0);
    mark.w = (1.0 - smoothstep(0.72, 0.82, s)) * level.x * land_fade(64.0).x;
  }
  mark.y = smoothstep(0.12, 0.3, land_noise(9, 23u, p));
  return Form(h, mark);
}

// Ice-wedge polygons about 16 m across, low mounds and thaw ponds.
fn land_tundra(p: vec3f, dir: vec3f, mountain: vec2f) -> Form {
  var h = vec2f(0.0);
  var mark = vec4f(0.0);
  let near = land_fade(5.0);
  if (near.x > 0.0) {
    let c = land_cells(4, 24u, p);
    let trough = 1.0 - smoothstep(0.4, 1.8, (c.d.y - c.d.x) * 16.0);
    h -= 0.45 * trough * near;
    mark.z = trough * near.x;
  }
  let mound = land_fade(32.0);
  if (mound.x > 0.0) { h += 1.4 * smoothstep(0.0, 0.5, land_noise(5, 25u, p)) * mound; }
  let fade = land_fade(32.0);
  if (fade.x > 0.0) {
    let c = land_cells(8, 26u, p);
    if (c.r.x < 0.45) {
      let north = land_north(dir);
      let flat_ = land_flat(c.v, dir);
      let v = flat_ - north * (0.4 * dot(flat_, north));
      let s = length(v) / (7.0 + 33.0 * c.r.y * c.r.y) + 1.1 * land_noise(5, 26u, p) + 0.55 * land_noise(4, 26u, p)
        + 4.0 * (1.0 - land_within(c));
      let level = 1.0 - smoothstep(vec2f(0.0), vec2f(0.3), mountain);
      h -= 1.3 * (1.0 - smoothstep(0.6, 1.1, s)) * level * fade;
      mark.w = (1.0 - smoothstep(0.7, 0.85, s)) * level.x * fade.x;
    }
  }
  return Form(h, mark);
}

// Flats just above sea level, cut by winding channels and pools that the sea
// level fills, with hummocks between.
fn land_wetland(p: vec3f) -> vec2f {
  let level = 1.1 + 0.3 * land_noise(3, 27u, p) * land_fade(8.0) + 0.15 * land_noise(2, 27u, p) * land_fade(4.0)
    + 0.25 * land_noise(6, 27u, p) * land_fade(64.0);
  let channel = 1.0 - smoothstep(0.015, 0.05, abs(land_noise(9, 28u, p) + 0.3 * land_noise(7, 28u, p)));
  let pool = smoothstep(0.22, 0.36, -land_noise(7, 29u, p));
  return level - 2.0 * max(channel, pool) * land_fade(32.0);
}

// The finest feature of each biome's landforms, metres: where the vertices hold
// it (see HOLD), the detail grid takes the biome's landforms from them.
const LAND_DESERT = 64.0;
const LAND_SAVANNA = 64.0;
const LAND_STEPPE = 1024.0;
const LAND_SHRUBLAND = 64.0;
const LAND_RAINFOREST = 64.0;
const LAND_TEMPERATE = 1024.0;
const LAND_ALPINE = 300.0;
const LAND_BOREAL = 64.0;
const LAND_TUNDRA = 16.0;

// The part of landforms() that the vertices hold for the detail grid.
var<private> land_large: Form;

// Whether a biome of weights `w` has landforms left to evaluate here.
fn land_wanted(w: vec2f, finest: f32) -> bool {
  return w.x + w.y > 0.0 && !(holds(finest) && holding());
}

// Adds to `land_large` what a biome added to `total` since `before`, if the
// vertices hold it. A difference leaves the mesh's arithmetic as it was.
fn land_keep(total: Form, before: Form, finest: f32) {
  if (holds(finest)) {
    land_large.height += total.height - before.height;
    land_large.mark += total.mark - before.mark;
  }
}

fn land_add(total: ptr<function, Form>, form: Form, share: vec2f, finest: f32) {
  let before = *total;
  (*total).height += share * form.height;
  (*total).mark += share.x * form.mark;
  land_keep(*total, before, finest);
}

fn land_raise(total: ptr<function, Form>, rise: vec2f, finest: f32) {
  let before = *total;
  (*total).height += rise;
  land_keep(*total, before, finest);
}

// `height` with the landforms of the biomes of weights `w` on it; `painted` is
// the share of painted biomes.
fn landforms(p: vec3f, dir: vec3f, height: vec2f, w: array<vec2f, 10>, ground: Desert, mountain: vec2f, away: vec2f,
  painted: vec2f) -> Form {
  let land = smoothstep(vec2f(3.0), vec2f(40.0), height);
  var form = Form(vec2f(0.0), vec4f(0.0));
  // Hills stay low where the base is nearly flat, and water has no way round.
  let raised = smoothstep(vec2f(20.0), vec2f(200.0), height);
  if (land.x + land.y > 0.0) {
    if (holding()) {
      form = Form(vec2f(held.rise.w), held.mark);
      let steep = w[biome_ALPINE] * land_fade(2048.0);
      land_slope[0] += steep.x * held.rise.xyz;
      land_slope[1] += steep.y * held.rise.xyz;
    }
    if (land_wanted(w[biome_DESERT], LAND_DESERT)) {
      land_add(&form, land_desert(p, dir, ground, mountain), w[biome_DESERT], LAND_DESERT);
    }
    if (land_wanted(w[biome_SAVANNA], LAND_SAVANNA)) {
      land_add(&form, land_savanna(p, mountain), w[biome_SAVANNA], LAND_SAVANNA);
    }
    let steppe = w[biome_STEPPE];
    if (land_wanted(steppe, LAND_STEPPE)) {
      // Long rolling hills and shallow valleys.
      let rise = land_hills(13, 11u, 0.0, p);
      land_raise(&form, steppe * raised * rise * (45.0 * land_fade(4096.0) + 14.0 * land_noise(10, 12u, p) * land_fade(1024.0)),
        LAND_STEPPE);
    }
    let shrubland = w[biome_SHRUBLAND];
    if (land_wanted(shrubland, LAND_SHRUBLAND)) {
      // Rugged hills with gullies.
      let rise = land_hills(11, 13u, 0.03, p);
      let gully = abs(land_noise(8, 14u, p) + 0.3 * land_noise(6, 14u, p));
      land_raise(&form, shrubland * raised * rise * (55.0 * land_fade(1024.0)
        + 24.0 * land_ridge(land_noise(9, 13u, p)) * land_fade(256.0)
        - 7.0 * (1.0 - smoothstep(0.0, 0.08, gully)) * land_fade(64.0)), LAND_SHRUBLAND);
    }
    let rainforest = w[biome_RAINFOREST];
    if (land_wanted(rainforest, LAND_RAINFOREST)) {
      // Steep, closely cut ridges.
      let rise = land_hills(12, 15u, 0.12, p);
      land_raise(&form, rainforest * raised * rise * (120.0 * land_fade(1024.0)
        + 22.0 * land_ridge(land_noise(9, 15u, p)) * land_fade(256.0)
        + 6.0 * land_ridge(land_noise(7, 15u, p)) * land_fade(64.0)), LAND_RAINFOREST);
    }
    let temperate = w[biome_TEMPERATE] * away;
    if (land_wanted(temperate, LAND_TEMPERATE)) {
      // Rounded hills.
      land_raise(&form, temperate * raised * 30.0 * sqrt(land_hills(11, 16u, 0.0, p)) * land_fade(1024.0), LAND_TEMPERATE);
    }
    if (land_wanted(w[biome_ALPINE], LAND_ALPINE)) {
      land_add(&form, land_alpine(p, w[biome_ALPINE]), w[biome_ALPINE], LAND_ALPINE);
    }
    if (land_wanted(w[biome_BOREAL], LAND_BOREAL)) {
      land_add(&form, land_boreal(p, dir, mountain), w[biome_BOREAL], LAND_BOREAL);
    }
    if (land_wanted(w[biome_TUNDRA], LAND_TUNDRA)) {
      land_add(&form, land_tundra(p, dir, mountain), w[biome_TUNDRA], LAND_TUNDRA);
    }
  }
  // Hollows stay out of the sea: rivers are routed over this ground.
  var h = max(height + land * form.height, min(height, vec2f(3.0)));
  // Painted wetland flattens only low ground, where the natural one lies.
  let wetland = w[biome_WETLAND] * (1.0 - painted * smoothstep(vec2f(60.0), vec2f(140.0), h));
  if (wetland.x + wetland.y > 0.0) {
    h += select(vec2f(0.0), (land_wetland(p) - h) * wetland * smoothstep(vec2f(0.0), vec2f(2.0), h), h > vec2f(0.0));
  }
  return Form(h, form.mark);
}
