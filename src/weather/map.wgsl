// Repaints a band of one face of the weather map: r cloud cover, g type, b cirrus,
// a the height of the cloud base (density.wgsl's cloud_base); coarser levels keep
// the maximum cover there. The map lies in wind coordinates, which the winds' mean
// drift turns about the spin axis. Follows noise.wgsl and pattern.wgsl.

// One sweep over the whole map, so that all of it shows the same moment.
struct Sweep {
  spin: vec2f,          // cos and sin from wind to surface coordinates
  weight: vec2f,        // of the two background phases
  age: vec2f,           // seconds each phase is from its undistorted middle
  shift: vec2f,         // radians each phase's pattern is turned by, new every cycle
  turn: f32,            // wind strength over the planet's radius
  share: f32,           // of the new paint
  fair: f32,            // how much the player's start is still given fair weather
  dry: f32,             // factor on the air's saturation deficit: 1 normal, below 1 humid
  stable: f32,          // -1 unstable, 1 stable
  warm: f32,            // degrees above normal
  thin: f32,            // what dry air leaves of a small cloud
  humid: f32,           // -1 very dry, 1 very humid
  warmest: vec2f,       // for air_swing
}
// The first row of the band and the face it lies on.
struct Band { row: u32, face: u32 }
struct System {
  centre: vec3f, radius: f32,
  strength: f32, twist: f32, phase: f32,
  kind: f32,            // the hemisphere's sign times 1 low, 2 tropical cluster, 3 high, 4 seat
}

// Systems are uploaded as eight snorm16, scaled as systems.ts packs them.
fn system_at(i: i32) -> System {
  let v = systems[i];
  let a = unpack2x16snorm(v.x);
  let b = unpack2x16snorm(v.y);
  let c = unpack2x16snorm(v.z) * 4.0;
  let d = unpack2x16snorm(v.w) * vec2f(8.0, 4.0);
  return System(vec3f(a, b.x), b.y, c.x, c.y, d.x, d.y);
}

@group(0) @binding(1) var<uniform> sweep: Sweep;
@group(0) @binding(2) var<uniform> band_at: Band;
// Surface moisture from the climate model.
@group(0) @binding(3) var moisture: texture_cube<f32>;
@group(0) @binding(4) var<uniform> systems: array<vec4u, ${SYSTEMS}>;
@group(0) @binding(5) var pattern_systems: texture_cube<f32>;
@group(0) @binding(6) var pattern_fields: texture_cube<f32>;
@group(0) @binding(7) var pattern_sampler: sampler;
@group(0) @binding(8) var before: texture_2d<f32>;
@group(0) @binding(9) var weather_out: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(10) var weather_in: texture_2d_array<f32>;
// Mean height of the ground over tens of kilometres, in the units of the cloud base.
@group(0) @binding(11) var ground_height: texture_cube<f32>;

// The player's start is given fair weather.
const START = vec3f(${START});
// Mean of the stored cell pattern.
const CELLS = 0.45;

fn band(lat: f32, centre: f32, width: f32) -> f32 {
  let x = (lat - centre) / width;
  return exp(-min(x * x, 30.0));
}

// Rodrigues rotation of p about the unit axis.
fn turned(p: vec3f, axis: vec3f, angle: f32) -> vec3f {
  let c = cos(angle);
  return p * c + cross(axis, p) * sin(angle) + axis * dot(axis, p) * (1.0 - c);
}

fn about_pole(p: vec3f, angle: f32) -> vec3f {
  let c = cos(angle);
  let s = sin(angle);
  return vec3f(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
}

// What the cloud systems add at a point: their say in the cloud level, towers and
// cirrus, and where their rotation takes the background pattern from.
struct Storms { source: vec3f, arms: f32, towers: f32, high: f32 }

// `weight` lessens every system, their high cloud and their turning with them.
fn storms_at(d: vec3f, weight: f32) -> Storms {
  var s = Storms(d, 0.0, 0.0, 0.0);
  for (var i = 0; i < ${SYSTEMS}; i++) {
    var system = system_at(i);
    let away = distance(d, system.centre) / system.radius;
    if (away >= 2.6 || system.strength <= 0.0) { continue; }
    system.strength *= weight;
    let sort = abs(system.kind);
    if (sort > 2.5) {
      // A high's sinking air clears the sky out to where its wind ends.
      let calm = system.strength * (1.0 - smoothstep(0.2, 2.0, away));
      s.arms -= 0.75 * calm;
      s.high -= 0.3 * calm;
      continue;
    }
    system.twist *= weight;
    let hemisphere = sign(system.kind);
    let tropical = sort > 1.5;
    // A low deeper than middling spreads wider more than it thickens.
    let depth = select(max(system.strength, 1.0), 1.0, tropical);
    let thick = system.strength - 0.75 * (depth - 1.0);
    // Reaches nothing at the edge, so that a passing system leaves no step.
    let spread = 0.7 / depth;
    let fall = max(exp(-away * away * spread) - exp(-6.76 * spread), 0.0);
    let east = normalize(cross(vec3f(0.0, 0.0, 1.0), system.centre));
    let north = cross(system.centre, east);
    let local = vec2f(dot(d, east), dot(d, north)) / system.radius;
    let angle = atan2(local.y, local.x + 1e-6);
    // Lows turn anticlockwise north of the equator, and their arms curl inward that way.
    let spiral = cos(2.0 * angle + hemisphere * 6.0 * sqrt(away + 0.05) - hemisphere * system.phase);
    if (tropical) {
      s.arms += system.strength * fall * (0.6 + 0.3 * spiral);
      s.towers += system.strength * fall;
      s.high += system.strength * fall * 0.35;
    } else {
      // The cold front trails from the centre toward the equator and the west.
      let trail = -hemisphere * local.y;
      let off = (local.x - 0.35 + 0.3 * trail * trail) / (0.16 + 0.05 * abs(trail));
      let front = system.strength * exp(-min(off * off, 30.0)) * smoothstep(0.1, 0.6, trail) * (1.0 - smoothstep(1.4, 2.3, trail));
      // The arms meet in the middle, where they would be finer than a texel. The deeper the low,
      // the more its gaps fill, as its strongest wind lies among them.
      let arms = 1.3 * spiral / (depth * depth) + 0.2 + 4.0 * (depth - 1.0);
      s.arms += thick * fall * mix(0.8, arms, smoothstep(0.05, 0.45, away)) + 0.55 * front;
      s.towers += 0.35 * front;
      s.high += thick * sqrt(fall) * 0.15;
    }
    s.source = turned(s.source, system.centre, -hemisphere * system.twist * fall);
  }
  return s;
}

// The two phases of the background, carried by the wind of their latitude from
// where they were undistorted. Mixed so that contrast, and so cover, stays.
struct Ground { a: vec4f, b: vec3f }

fn background(source: vec3f, lat: f32) -> Ground {
  // Trades, westerlies, polar easterlies, m/s.
  let speed = dot(vec3f(1.0, smoothstep(${WEST}, abs(lat)), smoothstep(${POLAR}, abs(lat))), vec3f(${BELTS}));
  let angle = speed * sweep.turn / max(cos(radians(lat)), 0.3);
  let mean_a = vec4f(0.5, 0.5, CELLS, 0.5);
  var a = vec4f(0.0);
  var b = vec3f(0.0);
  for (var k = 0; k < 2; k++) {
    let w = sweep.weight[k];
    if (w <= 0.0) { continue; }
    let p = about_pole(source, sweep.shift[k] - angle * sweep.age[k]);
    a += w * (textureSampleLevel(pattern_systems, pattern_sampler, p, 0.0) - mean_a);
    b += w * (textureSampleLevel(pattern_fields, pattern_sampler, p, 0.0).rgb - 0.5);
  }
  let k = 1.0 / length(sweep.weight);
  a = a * k + mean_a;
  return Ground(vec4f((a.r - 0.5) / 0.6, (a.g - 0.5) / 0.6, a.b, (a.a - 0.5) / 0.6), b * k / 0.6);
}

@compute @workgroup_size(8, 8)
fn paint(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(weather_out).x;
  let face = band_at.face;
  let texel = id.xy + vec2u(0u, band_at.row);
  let uv = (vec2f(texel) + 0.5) / f32(size);
  let q = face_dir(face, uv.x * 2.0 - 1.0, uv.y * 2.0 - 1.0);
  let d = vec3f(sweep.spin.x * q.x - sweep.spin.y * q.y, sweep.spin.y * q.x + sweep.spin.x * q.y, q.z);
  let lat = degrees(asin(clamp(d.z, -1.0, 1.0)));
  let tropics = band(lat, 5.0, 9.0);
  let stormy = band(abs(lat), 50.0, 14.0);

  // At first no system reaches the sky over the start.
  let storms = storms_at(d, 1.0 - sweep.fair * (1.0 - smoothstep(0.08, 0.16, distance(d, START))));
  let ground = background(storms.source, lat);
  // The climate stays with the ground.
  let moist = textureSampleLevel(moisture, pattern_sampler, d, 0.0).r;
  // Wanted cloudiness by latitude.
  var want = 0.27 + 0.3 * tropics - 0.12 * band(abs(lat), 23.0, 10.0) + 0.24 * stormy + 0.06 * band(abs(lat), 85.0, 18.0);
  want += 0.45 * (moist - 0.5);

  let level = ground.a.r + 0.42 * storms.arms + 0.62 * (want - 0.5) - ${BIAS};
  let core = smoothstep(-0.02, 0.22, level);
  // Broken fair-weather fields around and between the systems, drawn up into streets.
  let street = smoothstep(-0.15, 0.3, ground.a.a);
  let field = smoothstep(-0.05, 0.25, ground.b.r + 0.35 * (want - 0.45));
  // Sheets away from the tropics break into cells about 100 km across.
  let cells = smoothstep(0.02, 0.4, ground.a.b);
  let cellular = (1.0 - tropics) * (1.0 - smoothstep(0.6, 0.95, core));
  var cover = max(core * 0.95 * mix(1.0, 0.25 + 0.9 * cells, cellular), field * street * 0.5 * smoothstep(-0.25, 0.0, level));

  // 0 stratocumulus sheet, 0.45 cumulus, 1 tower.
  var kind = 0.45 - 0.35 * smoothstep(0.3, 0.8, core) * (1.0 - tropics) + 0.25 * ground.b.g;
  let towers = smoothstep(0.55, 0.95, core) * smoothstep(0.0, 0.35, ground.b.b) * (tropics + 0.45 * stormy)
    + core * storms.towers * smoothstep(-0.2, 0.25, ground.b.b);
  kind = mix(kind, 1.0, clamp(towers * 1.5, 0.0, 1.0));

  let high = ground.a.g + 0.15 * (tropics + stormy) - 0.05 + storms.high;
  var cirrus = smoothstep(0.05, 0.45, high);

  // Fair-weather cumulus at the start, with a ragged border.
  if (sweep.fair > 0.0 && distance(d, START) < 0.08) {
    let near = sweep.fair * (1.0 - smoothstep(0.015, 0.05, distance(d, START) + 0.02 * fbm(d * 40.0, 3)));
    cover = mix(cover, clamp(0.09 + 0.2 * fbm(d * 180.0, 3), 0.04, 0.18), near);
    kind = mix(kind, 0.22, near);
    cirrus *= 1.0 - 0.8 * near;
  }

  // Sundqvist: cover = 1 - sqrt(deficit / critical deficit), so scaling the air's
  // deficit scales what is missing from a full sky. Clear air keeps its distance
  // from saturation in the level. That empties a sky of small clouds at once, so
  // in dry air those thin out instead.
  cover *= smoothstep(0.02, 0.12, cover);
  let clouded = select(clamp(1.5 * level, -1.0, 0.0), cover, cover > 0.0);
  // Moist air fills in from where the air is nearest saturation, so that clear
  // regions stay apart from cloudy ones; dry air empties by the deficit.
  cover = select(
    clamp(max(1.0 - (1.0 - clouded) * sweep.dry, clouded * sweep.thin), 0.0, 1.0),
    mix(cover, 1.0, min(1.4 * sweep.humid, 1.0) * smoothstep(-0.45, 0.15, level)),
    sweep.humid > 0.0);
  let veiled = select(clamp(2.0 * (high - 0.05), -1.0, 0.0), cirrus, cirrus > 0.0);
  cirrus = clamp(1.0 - (1.0 - veiled) * sweep.dry, 0.0, 1.0);

  // Stable air spreads into low sheets; unstable air, and warmth, build towers.
  kind = mix(kind, 1.0, max(-sweep.stable, 0.0) * (0.6 + 0.35 * core)) + 0.015 * sweep.warm;
  kind *= 1.0 - max(sweep.stable, 0.0);
  cover = 1.0 - pow(1.0 - min(cover, 0.999), 1.0 + 1.5 * max(sweep.stable, 0.0));
  // A broken sheet wherever the air is not far from saturation.
  cover = max(cover, 0.7 * max(sweep.stable, 0.0) * smoothstep(-0.6, -0.1, level) * min(sweep.thin, 1.0));

  // The cloud base stands 125 m higher for every degree between the air's
  // temperature and its dew point: more over dry ground, under open sky and in
  // the afternoon. Air that rises from high ground condenses as far above that
  // ground. The sea has it as low as it goes.
  let highland = textureSampleLevel(ground_height, pattern_sampler, d, 0.0).r;
  let spread = air_gap(moist, cover, sweep.humid) + air_swing(d, sweep.warmest, moist, cover);
  let above = mix(1200.0, clamp(125.0 * spread, 1200.0, 3200.0), smoothstep(0.0, 0.004, highland));
  var painted = vec4f(cover, clamp(kind, 0.0, 1.0), cirrus, (above - 1200.0) / 4800.0 + highland);
  painted = saturate(painted);
  if (sweep.share < 1.0) { painted = mix(textureLoad(before, vec2u(id.xy), 0), painted, sweep.share); }
  textureStore(weather_out, texel, 0, painted);
}

// Averages coverage, type and cirrus; alpha keeps the maximum coverage, for cloud_bound.
@compute @workgroup_size(8, 8)
fn weather_mip(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(weather_out).x;
  if (id.x >= size || id.y >= size) { return; }
  let base = vec2i(id.xy) * 2;
  let last = vec2i(textureDimensions(weather_in)) - 1;
  // Level 0 keeps the cloud base in alpha, the others their maximum cover.
  let finest = textureDimensions(weather_in).x == 2u * ${HALF};
  var sum = vec3f(0.0);
  var peak = 0.0;
  // One ring of neighbours is included in the maximum, so that bilinear lookups stay covered.
  for (var y = -1; y < 3; y++) {
    for (var x = -1; x < 3; x++) {
      let t = textureLoad(weather_in, clamp(base + vec2i(x, y), vec2i(0), last), 0, 0);
      peak = max(peak, select(t.a, t.r, finest));
      if (x >= 0 && x < 2 && y >= 0 && y < 2) { sum += t.rgb; }
    }
  }
  textureStore(weather_out, id.xy, 0, vec4f(sum * 0.25, peak));
}
