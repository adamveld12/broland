// The ground of any world without a sea or life. Mirrors bare.ts, formula for
// formula. A world puts its own shader after it, which gives land_Own,
// land_CROWD, land_DEPTH, land_MOUND, land_HOLD, land_start(), land_kept(), land_colour() and land_face(): see bareCode.
// Needs `body_RADIUS`, the body's height bounds, the numbers of noises and levels and hash() and corner() of
// terrain.wgsl before it. As there, no large coordinate is held in f32: positions are
// metres from the tile centre, and each lattice carries that centre's cell and
// fraction, computed in 64-bit.

struct bare_Octave {
  cell: vec3i,
  seed: u32,
  frac: vec3f,
  wavelength: f32,   // of the noise; the cell size of a crater lattice
}

struct bare_Tile {
  center: vec3f,     // unit direction of the tile centre
  // The square of samples, for bare-producer.wgsl: as `Tile` of terrain.wgsl.
  faceU: vec3f,
  quad: f32,         // cube-face units per grid quad
  faceV: vec3f,
  centerLength: f32, // of the cube point of the tile centre
  spacing: f32,      // nominal metres between vertices
  parentSpacing: f32,
  slot: u32,
  painted: u32,
  own: land_Own,
  noises: array<bare_Octave, bare_NOISES>,  // wavelengths halving from 1600 km, or less on a small body
  levels: array<bare_Octave, bare_LEVELS>,  // crater lattices, cells halving from bare_LARGEST_CELL
}

@group(0) @binding(0) var<uniform> bare: bare_Tile;

struct bare_Ground {
  height: vec2f,     // at the tile's spacing and at its parent's
  colour: vec3f,     // reflectance, linear
}

// Noise index of the relief that goes with crater level 0.
const bare_LEVEL_NOISE = 4;

// What the steps of the ground add up, coarse to fine; a tile keeps it at its
// vertices after the large levels, and goes on from there between them.
struct bare_State {
  a: vec4f,          // xy: height at both spacings; z: tone; w: age of what has wiped the ground since
  b: vec4f,          // x: fresh dust; y: rays; z: share of smooth plains; w: albedo of the large ground
  c: vec4f,          // x: factor on the small roughness; y: share of the stones that lie here; z: share under dunes
}

var<private> bare_state: bare_State;
// The six largest noises, which land_start leaves for the two largest levels.
var<private> bare_early: array<f32, 6>;

fn bare_noise(i: i32, local: vec3f) -> f32 {
  let o = bare.noises[i];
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
fn bare_weights(wavelength: f32, spacings: vec2f) -> vec2f {
  return saturate((wavelength / (2.0 * spacings) - 1.0) / 0.3);
}

// Height a crater adds at x radii from its middle. `fresh` is 1 for a new one
// and falls as it wears; `grain` roughens the ejecta, `broken` slumps the walls
// of a large one and `jagged` roughens them.
fn bare_profile(x: f32, diameter: f32, fresh: f32, grain: f32, broken: f32, jagged: f32) -> f32 {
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
fn bare_jagged(index: i32, local: vec3f, spacings: vec2f) -> f32 {
  let a = bare_weights(bare.noises[index].wavelength, spacings).x;
  let b = bare_weights(bare.noises[index + 1].wavelength, spacings).x;
  return a * bare_noise(index, local) + 0.5 * b * bare_noise(index + 1, local);
}

// Craters of the levels `from` up to `to`, from the largest to the smallest,
// with the ground's roughness at the same scales, onto bare_state.
fn bare_craters(delta: vec3f, spacings: vec2f, from_: i32, to: i32) {
  let dir = bare.center + delta;
  let local = delta * body_RADIUS;
  var h = bare_state.a.xy;
  var tone = bare_state.a.z;
  var erased = bare_state.a.w;
  var bright = bare_state.b.x;
  let mare = bare_state.b.z;
  let own = bare_state.c;

  for (var k = from_; k < to; k++) {
    let o = bare.levels[k];
    let size = o.wavelength;
    if (0.44 * size <= 2.0 * spacings.x) { break; }
    let index = k + bare_LEVEL_NOISE;
    var n: f32;
    if (index < 6) {
      n = bare_early[index];
    } else {
      n = bare_noise(index, local);
    }
    let wavelength = bare.noises[index].wavelength;
    let weight = bare_weights(wavelength, spacings);
    // Old crater country is rough and the flooded floors smooth; below a hundred
    // metres the dust rolls gently on both.
    let rough = mix(mix(0.026, 0.005, mare), 0.035, 1.0 - smoothstep(3.0, 100.0, wavelength))
      * (1.0 - 0.45 * smoothstep(8000.0, 60000.0, wavelength));
    h += weight * (rough * wavelength) * n * mix(own.x, 1.0, smoothstep(50.0, 400.0, wavelength));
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
      for (var second = 0u; second < select(select(select(2u, 2u + land_CROWD, size > 15000.0), 3u, size < 200.0), 4u, size < 40.0); second++) {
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
        if (second == 3u && size < 40.0) {
          let share = f32(b & 1023u) / 1023.0;
          let stone = size * (0.035 + 0.09 * share * share * share * share) * land_MOUND;
          let x = sqrt(max(across, 0.0)) / stone * (1.0 + 0.3 * clamp(n, -1.0, 1.0));
          if (x >= 1.0 || (b & 0x100000u) == 0u) { continue; }
          let w = inside * bare_weights(3.0 * stone, spacings) * saturate((own.y - f32((b >> 21u) & 1023u) / 1023.0) * 8.0 + own.y);
          h += w * 0.7 * stone * (1.0 - x * x);
          bright = max(bright, w.x * saturate(3.0 * (1.0 - x)));
          continue;
        }
        // Sizes within a level fall off as the whole does, about size^-2.
        let radius = select(0.11, 0.055, second == 2u && size < 200.0) * size / sqrt(1.0 - 0.75 * f32(b & 1023u) / 1024.0);
        let x = sqrt(max(across, 0.0)) / radius * (1.0 + 0.12 * clamp(n, -1.0, 1.0));
        if (x >= 1.6) { continue; }
        let age = f32((b >> 10u) & 1023u) / 1023.0;
        // Lava buried what is older than it; the small ones have gathered since.
        let buried = mare * saturate((mix(0.65, 0.86, smoothstep(200.0, 3000.0, radius)) - age) * 8.0);
        // A younger, larger crater has wiped away older ones.
        let keep = inside * (1.0 - buried) * land_kept(radius, age) * saturate(1.0 + 6.0 * (age - erased));
        if (keep <= 0.0) { continue; }
        // Small craters keep more of their depth: the dust under them is young.
        let fresh = mix(mix(0.45, 0.16, smoothstep(4.0, 400.0, radius)), 1.0, age * age * age);
        let w = keep * bare_weights(2.0 * radius, spacings);
        var broken = 0.0;
        var jagged = 0.0;
        if (radius > 5500.0) { broken = bare_noise(index + 2, local); }
        if (radius > 1500.0) { jagged = bare_jagged(index + 3, local, spacings); }
        h += w * bare_profile(x, 2.0 * radius, fresh * land_DEPTH, 0.8 * n, broken, jagged);
        let cover = saturate((1.35 - x) / 0.35);
        wiped = max(wiped, keep * cover * age);
        let young = saturate((age - 0.84) / 0.16);
        bright = max(bright, w.x * young * saturate((1.6 - x) / 0.8));
      }
    }
    erased = wiped;
  }
  bare_state.a = vec4f(h, tone, erased);
  bare_state.b.x = bright;
}

// The ground at direction `bare.center + delta`.
fn bare_ground(delta: vec3f, spacings: vec2f) -> bare_Ground {
  land_start(delta, spacings);
  bare_craters(delta, spacings, 0, bare_LEVELS);
  return bare_Ground(clamp(bare_state.a.xy, vec2f(bare_MIN_HEIGHT), vec2f(bare_MAX_HEIGHT)), land_colour());
}
