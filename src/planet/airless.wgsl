// The land of a world without air. Mirrors airless.ts, formula for formula.
// Needs `body_RADIUS`, the body's height bounds and hash() and corner() of
// terrain.wgsl before it, see airlessCode. As there, no large coordinate is held in f32: positions are
// metres from the tile centre, and each lattice carries that centre's cell and
// fraction, computed in 64-bit.

struct airless_Octave {
  cell: vec3i,
  seed: u32,
  frac: vec3f,
  wavelength: f32,   // of the noise; the cell size of a crater lattice
}

struct airless_Basin {
  at: vec4f,         // xyz: from the tile centre, unit sphere; w: radius, m
  form: vec4f,       // x: depth, m; y: 1 if lava flooded it
}

// A large young crater, whose rays reach far beyond any lattice.
struct airless_Young {
  at: vec4f,         // xyz: from the tile centre; w: radius, m
  east: vec4f,       // xyz: a tangent there; w: how far the rays go, m
  north: vec4f,      // xyz: the tangent across it
}

struct airless_Tile {
  center: vec3f,     // unit direction of the tile centre
  shore: f32,        // value of the flood field at the edge of the maria
  // The square of samples, for airless-producer.wgsl: as `Tile` of terrain.wgsl.
  faceU: vec3f,
  quad: f32,         // cube-face units per grid quad
  faceV: vec3f,
  centerLength: f32, // of the cube point of the tile centre
  spacing: f32,      // nominal metres between vertices
  parentSpacing: f32,
  slot: u32,
  painted: u32,
  basins: array<airless_Basin, 12>,
  young: array<airless_Young, 8>,
  noises: array<airless_Octave, 24>,  // wavelengths halving from 1600 km
  levels: array<airless_Octave, 20>,  // crater lattices, cells halving from 560 km
}

@group(0) @binding(0) var<uniform> airless: airless_Tile;

struct airless_Ground {
  height: vec2f,     // at the tile's spacing and at its parent's
  colour: vec3f,     // reflectance, linear
}

// Noise index of the relief that goes with crater level 0.
const airless_LEVEL_NOISE = 4;
const airless_LEVELS = 20;
const airless_LARGEST_CELL = 560000.0;

// What the steps of the ground add up, coarse to fine; a tile keeps it at its
// vertices after the large levels, and goes on from there between them.
struct airless_State {
  a: vec4f,          // xy: height at both spacings; z: tone; w: age of what has wiped the ground since
  b: vec4f,          // x: fresh dust; y: rays; z: share of mare; w: albedo of the large ground
}

var<private> airless_state: airless_State;
// The six largest noises, which airless_start leaves for the two largest levels.
var<private> airless_early: array<f32, 6>;

fn airless_noise(i: i32, local: vec3f) -> f32 {
  let o = airless.noises[i];
  let p = o.frac + local / o.wavelength;
  let base = floor(p);
  let c = o.cell + vec3i(base);
  let f = p - base;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let x00 = mix(corner(c, o.seed, f), corner(c + vec3i(1, 0, 0), o.seed, f - vec3f(1, 0, 0)), u.x);
  let x10 = mix(corner(c + vec3i(0, 1, 0), o.seed, f - vec3f(0, 1, 0)), corner(c + vec3i(1, 1, 0), o.seed, f - vec3f(1, 1, 0)), u.x);
  let x01 = mix(corner(c + vec3i(0, 0, 1), o.seed, f - vec3f(0, 0, 1)), corner(c + vec3i(1, 0, 1), o.seed, f - vec3f(1, 0, 1)), u.x);
  let x11 = mix(corner(c + vec3i(0, 1, 1), o.seed, f - vec3f(0, 1, 1)), corner(c + vec3i(1, 1, 1), o.seed, f - vec3f(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z) * 1.5;
}

// Zero below twice the sample spacing; full from 2.6 times it.
fn airless_weights(wavelength: f32, spacings: vec2f) -> vec2f {
  return saturate((wavelength / (2.0 * spacings) - 1.0) / 0.3);
}

// Height a crater adds at x radii from its middle. `fresh` is 1 for a new one
// and falls as it wears; `grain` roughens the ejecta, `broken` slumps the walls
// of a large one and `jagged` roughens them.
fn airless_profile(x: f32, diameter: f32, fresh: f32, grain: f32, broken: f32, jagged: f32) -> f32 {
  // Bowls below some 15 km, above that flat floors, terraced walls and a peak.
  let complex = smoothstep(11000.0, 19000.0, diameter);
  let km = diameter * 0.001;
  let full = mix(0.2 * diameter, 1044.0 * pow(km, 0.301), complex);
  let depth = fresh * full;
  let rim = fresh * mix(0.036 * diameter, 236.0 * pow(km, 0.399), complex);
  // Old walls stay rugged: this does not wear as fast as the depth.
  let rugged = 0.07 * (0.6 + 0.4 * fresh) * full * jagged * saturate((x - 0.35) * 4.0) * saturate((1.5 - x) * 2.5);
  if (x >= 1.0) {
    let fall = saturate((1.6 - x) / 0.6);
    return rim * fall * fall * fall * (1.0 + (grain + broken) * saturate((x - 1.0) * 6.0)) + rugged;
  }
  let bowl = rim - depth * (1.0 - x * x);
  if (complex <= 0.0) { return bowl + rugged; }
  // Slumped walls: terraces that wander and break, a lumpy floor and peaks.
  let t = saturate((x - 0.58) / 0.42 + 0.65 * broken * saturate((1.0 - x) * 5.0));
  let step = t * 3.0;
  let terraces = (floor(step) + smoothstep(0.2, 0.9, fract(step))) / 3.0;
  let wall = mix(t * t, terraces, 0.35 + 0.4 * fresh);
  let peak = saturate(1.0 - x / 0.27 + 0.9 * broken);
  let level = rim - depth * (1.0 - wall) + depth * (0.3 * peak * peak + 0.06 * broken * saturate((1.0 - x) * 5.0));
  return mix(bowl, level, complex) + rugged;
}

// The roughness of a crater of radius `radius` from the two noises at `index`.
fn airless_jagged(index: i32, local: vec3f, spacings: vec2f) -> f32 {
  let a = airless_weights(airless.noises[index].wavelength, spacings).x;
  let b = airless_weights(airless.noises[index + 1].wavelength, spacings).x;
  return a * airless_noise(index, local) + 0.5 * b * airless_noise(index + 1, local);
}

// Relief from the noise alone, the basins with their maria and the large young
// craters, into airless_state.
fn airless_start(delta: vec3f, spacings: vec2f) {
  let local = delta * body_RADIUS;

  var early: array<f32, 6>;
  for (var i = 0; i < 6; i++) { early[i] = airless_noise(i, local); }
  airless_early = early;
  let relief = 1400.0 * early[0] + 1100.0 * early[1] + 700.0 * early[2] + 400.0 * early[3];
  var h = vec2f(relief);

  // Basins, and the field whose high places lava filled.
  let ragged = 0.2 * early[2] + 0.14 * early[3] + 0.07 * early[4] + 0.035 * early[5];
  var flood = -1.0;
  for (var i = 0; i < 12; i++) {
    let basin = airless.basins[i];
    let d = length(delta - basin.at.xyz) * body_RADIUS / basin.at.w * (1.0 + ragged);
    if (d >= 1.8) { continue; }
    if (basin.form.y > 0.0) { flood = max(flood, 1.0 - d); }
    let ring = (d - 1.1) / 0.22;
    h += basin.form.x * (0.3 * exp(-ring * ring) * saturate((1.8 - d) * 2.0) - (1.0 - smoothstep(0.45, 1.15, d)));
  }
  let mare = smoothstep(-0.015, 0.015, flood - airless.shore);
  // The land sinks towards the shore over a wider strip than the colour changes in.
  h = mix(h, vec2f(-1700.0) + 0.18 * h, smoothstep(-0.14, 0.03, flood - airless.shore));

  var erased = 0.0;  // age of what has wiped the ground here since
  var bright = 0.0;
  var rays = 0.0;
  for (var i = 0; i < 8; i++) {
    let crater = airless.young[i];
    let from_ = delta - crater.at.xyz;
    let distance = length(from_) * body_RADIUS;
    if (distance >= crater.east.w) { continue; }
    let radius = crater.at.w;
    let x = distance / radius * (1.0 + 0.08 * early[5] + 0.05 * airless_noise(7, local));
    if (x < 1.6) {
      let fall = saturate((1.6 - x) / 0.6);
      h += airless_weights(2.0 * radius, spacings)
        * airless_profile(x, 2.0 * radius, 0.9, airless_noise(8, local), airless_noise(8 + i % 2, local), airless_jagged(10, local, spacings));
      erased = max(erased, 0.93 * saturate((1.35 - x) / 0.35));
      bright = max(bright, 0.8 * fall);
    }
    // Streaks of thrown dust, each direction with its own strength and length.
    let around = atan2(dot(from_, crater.north.xyz), dot(from_, crater.east.xyz)) * 0.15915494 + 0.5;
    var streak = 0.0;
    for (var k = 0; k < 2; k++) {
      let count = select(37, 113, k == 1);
      let turn = around * f32(count) + 0.6 * early[5];
      let at = floor(turn);
      let t = smoothstep(0.0, 1.0, turn - at);
      let a = hash(vec3i((i32(at) + count) % count, i, k), 0x52415953u);
      let b = hash(vec3i((i32(at) + 1 + count) % count, i, k), 0x52415953u);
      let strength = mix(f32(a & 1023u), f32(b & 1023u), t) / 1023.0;
      let reach = crater.east.w * (0.15 + 0.85 * mix(f32((a >> 10u) & 1023u), f32((b >> 10u) & 1023u), t) / 1023.0);
      let lit = saturate(strength * 2.6 - 1.5);
      streak = max(streak, lit * saturate(1.0 - distance / reach));
    }
    // Rays come in patches and knots, not as even spokes.
    streak *= saturate(0.75 + 0.9 * early[5] + 0.7 * airless_noise(7, local));
    let halo = saturate(1.0 - (x - 1.0) / 2.5);
    rays = max(rays, max(streak * smoothstep(1.2, 3.0, x), 0.45 * halo * halo * step(1.0, x)));
  }

  var tone = 0.0;
  for (var i = airless_LEVEL_NOISE; i < 6; i++) { tone += 0.07 * early[i]; }

  // Lava came in flows, some darker than others.
  let flow = smoothstep(-0.25, 0.25, early[2] + 0.5 * early[4]);
  let base = mix(0.152 * (1.0 + 0.16 * early[2] + 0.14 * early[3]),
    0.064 + 0.018 * flow + 0.012 * early[1] + 0.012 * early[3], mare);
  airless_state = airless_State(vec4f(h, tone, erased), vec4f(bright, rays * (0.12 + 0.05 * airless_noise(9, local)), mare, base));
}

// Craters of the levels `from` up to `to`, from the largest to the smallest,
// with the ground's roughness at the same scales, onto airless_state.
fn airless_craters(delta: vec3f, spacings: vec2f, from_: i32, to: i32) {
  let dir = airless.center + delta;
  let local = delta * body_RADIUS;
  var h = airless_state.a.xy;
  var tone = airless_state.a.z;
  var erased = airless_state.a.w;
  var bright = airless_state.b.x;
  let mare = airless_state.b.z;

  for (var k = from_; k < to; k++) {
    let o = airless.levels[k];
    let size = o.wavelength;
    if (0.44 * size <= 2.0 * spacings.x) { break; }
    let index = k + airless_LEVEL_NOISE;
    var n: f32;
    if (index < 6) {
      n = airless_early[index];
    } else {
      n = airless_noise(index, local);
    }
    let wavelength = airless.noises[index].wavelength;
    let weight = airless_weights(wavelength, spacings);
    // Old crater country is rough and the flooded floors smooth; below a hundred
    // metres the dust rolls gently on both.
    let rough = mix(mix(0.026, 0.005, mare), 0.035, 1.0 - smoothstep(3.0, 100.0, wavelength))
      * (1.0 - 0.45 * smoothstep(8000.0, 60000.0, wavelength));
    h += weight * (rough * wavelength) * n;
    // The dust is mottled most at the scales one sees standing on it.
    if (index >= 6) { tone += (0.025 + 0.025 * (1.0 - smoothstep(2.0, 60.0, wavelength))) * weight.x * n; }

    let q = o.frac + local / size - 0.5;
    let base = floor(q);
    let f = q - base + 0.5;
    let first = o.cell + vec3i(base);
    var wiped = erased;
    for (var j = 0; j < 8; j++) {
      let off = vec3i(j & 1, (j >> 1u) & 1, j >> 2u);
      let c = first + off;
      // Two craters to a cell; in the small ones also a pit, in the smallest a stone.
      for (var second = 0u; second < select(select(2u, 3u, size < 200.0), 4u, size < 40.0); second++) {
        let seed = o.seed ^ (second * 0x632be5abu);
        let a = hash(c, seed);
        let jitter = (vec3f(vec3u(a & 1023u, (a >> 10u) & 1023u, (a >> 20u) & 1023u)) + 0.5) / 1024.0;
        // From the crater's middle to here, in metres.
        let v = (f - vec3f(off) - jitter) * size;
        let radial = dot(v, dir);
        let across = dot(v, v) - radial * radial;
        if (across >= 0.16 * size * size) { continue; }
        // Only middles in a shell about the sphere make a crater, so that their
        // number goes by area.
        let lift = across * 0.5 / body_RADIUS - radial;
        let inside = saturate((0.3 - abs(lift) / size) * 10.0);
        if (inside <= 0.0) { continue; }
        let b = hash(c, seed ^ 0x9e3779b9u);
        if (second == 3u) {
          let share = f32(b & 1023u) / 1023.0;
          let stone = size * (0.035 + 0.09 * share * share * share * share);
          let x = sqrt(max(across, 0.0)) / stone * (1.0 + 0.3 * clamp(n, -1.0, 1.0));
          if (x >= 1.0 || (b & 0x100000u) == 0u) { continue; }
          let w = inside * airless_weights(3.0 * stone, spacings);
          h += w * 0.7 * stone * (1.0 - x * x);
          bright = max(bright, w.x * saturate(3.0 * (1.0 - x)));
          continue;
        }
        // Sizes within a level fall off as the whole does, about size^-2.
        let radius = select(0.11, 0.055, second == 2u) * size / sqrt(1.0 - 0.75 * f32(b & 1023u) / 1024.0);
        let x = sqrt(max(across, 0.0)) / radius * (1.0 + 0.12 * clamp(n, -1.0, 1.0));
        if (x >= 1.6) { continue; }
        let age = f32((b >> 10u) & 1023u) / 1023.0;
        // Lava buried what is older than it; the small ones have gathered since.
        let buried = mare * saturate((mix(0.65, 0.86, smoothstep(200.0, 3000.0, radius)) - age) * 8.0);
        // A younger, larger crater has wiped away older ones.
        let keep = inside * (1.0 - buried) * saturate(1.0 + 6.0 * (age - erased));
        if (keep <= 0.0) { continue; }
        // Small craters keep more of their depth: the dust under them is young.
        let fresh = mix(mix(0.45, 0.16, smoothstep(4.0, 400.0, radius)), 1.0, age * age * age);
        let w = keep * airless_weights(2.0 * radius, spacings);
        var broken = 0.0;
        var jagged = 0.0;
        if (radius > 5500.0) { broken = airless_noise(index + 2, local); }
        if (radius > 1500.0) { jagged = airless_jagged(index + 3, local, spacings); }
        h += w * airless_profile(x, 2.0 * radius, fresh, 0.8 * n, broken, jagged);
        let cover = saturate((1.35 - x) / 0.35);
        wiped = max(wiped, keep * cover * age);
        let young = saturate((age - 0.84) / 0.16);
        bright = max(bright, w.x * young * saturate((1.6 - x) / 0.8));
      }
    }
    erased = wiped;
  }
  airless_state.a = vec4f(h, tone, erased);
  airless_state.b.x = bright;
}

// Height, not yet bounded, and colour of airless_state.
fn airless_finish() -> airless_Ground {
  let s = airless_state;
  let albedo = clamp(s.b.w * (1.0 + s.a.z) + 0.075 * s.b.x + s.b.y, 0.05, 0.3);
  let tint = mix(vec3f(1.035, 0.995, 0.945), vec3f(0.975, 0.998, 1.045), s.b.z);
  return airless_Ground(s.a.xy, albedo * tint);
}

// The ground at direction `airless.center + delta`.
fn airless_ground(delta: vec3f, spacings: vec2f) -> airless_Ground {
  airless_start(delta, spacings);
  airless_craters(delta, spacings, 0, airless_LEVELS);
  var ground = airless_finish();
  ground.height = clamp(ground.height, vec2f(airless_MIN_HEIGHT), vec2f(airless_MAX_HEIGHT));
  return ground;
}
