// Auroras, marched at a third of the resolution: curtains that hang from the magnetic
// field lines around each pole. After Lawlor and Genetti 2011, "Interactive
// Volume Rendering Aurora on the GPU": where a curtain stands depends on the foot
// of its field line alone, and its light and colour on the height alone. In
// place of their map of feet, curtains are the level lines of a field made of
// noise: how far off the next may be sets the length of a step, and the light of
// one crossed within it is integrated exactly, so that none, however thin, is missed. Distances are in km.
// Put bodyWgsl and frame.wgsl in front.

struct aurora_Uniforms {
  // Magnetic north, in surface axes.
  pole: vec3f,
  // 0 on a quiet night to 1 at the height of a storm.
  activity: f32,
  // Middles of the two ovals.
  north: vec3f,
  // Angle from there to the oval, radians.
  radius: f32,
  south: vec3f,
  // Radians a pixel of this pass spans.
  pixel: f32,
  // To the sun; `Frame` has the moon by night.
  sun: vec3f,
  brightness: f32,
  // How far the folds, curls, rays and patches have drifted along the oval, turns of it times their tiles.
  drift: vec4f,
  // Pixels of this pass.
  size: vec2f,
}
@group(1) @binding(0) var<uniform> aurora_u: aurora_Uniforms;
@group(1) @binding(1) var aurora_sampler: sampler;
// Four smooth noises, -1 to 1, that repeat; 16 cells a side.
@group(1) @binding(2) var aurora_noise: texture_2d<f32>;
// See spectrum.ts: light per km by height, and by how hard the electrons are.
@group(1) @binding(3) var aurora_table: texture_2d<f32>;
@group(1) @binding(4) var aurora_edge: sampler;

const RADIUS = body_RADIUS / 1000.0;
const PI = 3.14159265359;
const BOTTOM = ${BOTTOM};
const TOP = ${TOP};
// Altitude of the feet.
const FOOT = 110.0;
// Of the noise around the oval, whole so that it closes, for each size of fold: cells of some 450, 100 and 25 km.
const TILES = vec3f(2.0, 9.0, 36.0);
// Km to a tile across the oval, so that cells are about square.
const ACROSS = 14000.0 / TILES;
// Rays along a curtain: cells of 3 km, and patches of 60 km.
const RAY_TILES = 290.0;
const PATCH_TILES = 14.0;
// Km from one curtain to the next, and half the width of one.
const SPACING = 42.0;
const WIDTH = 1.1;
// Nothing is this far from the oval's middle line.
const REACH = 420.0;
const STEPS = 64;

@vertex
fn aurora_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

struct Oval {
  centre: vec3f,
  // From there towards midnight, and square to it.
  midnight: vec3f,
  dawn: vec3f,
}

fn ovalAt(at: vec3f) -> Oval {
  let centre = select(aurora_u.south, aurora_u.north, dot(at, aurora_u.pole) > 0.0);
  let night = -aurora_u.sun;
  let midnight = normalize(night - centre * dot(night, centre) + vec3f(1e-5, 0.0, 0.0));
  return Oval(centre, midnight, cross(centre, midnight));
}

// The foot of the field line of a dipole through a point `height` up: it leans
// to the pole on the way down, by half the tangent of the angle from it.
fn footOf(at: vec3f, height: f32) -> vec3f {
  let up = normalize(at);
  let m = dot(up, aurora_u.pole);
  return normalize(up + (aurora_u.pole - up * m) * ((height - FOOT) / (2.0 * m * (RADIUS + FOOT))));
}

struct Sample {
  height: f32,
  // Turns around the oval from midnight, and km away from the pole of its middle line.
  turn: f32,
  away: f32,
  // Km across the curtains, which stand where this is a multiple of SPACING.
  level: f32,
  night: f32,
}

fn sampleAt(at: vec3f, oval: Oval, footprint: f32) -> Sample {
  let height = length(at) - RADIUS;
  let foot = footOf(at, height);
  let x = dot(foot, oval.midnight);
  let y = dot(foot, oval.dawn);
  let turn = atan2(y, x) / (2.0 * PI);
  let away = (atan2(length(vec2f(x, y)), dot(foot, oval.centre)) - aurora_u.radius) * (RADIUS + FOOT);
  // Hidden by daylight, and faint around noon.
  let dark = 1.0 - smoothstep(-0.2, -0.06, dot(foot, aurora_u.sun));
  let night = dark * (0.12 + 0.88 * smoothstep(-0.75, 0.55, cos(2.0 * PI * turn + 0.25)));
  if (abs(away) > REACH || night <= 0.0) { return Sample(height, turn, away, 1e6, 0.0); }
  let wild = aurora_u.activity;
  let broad = textureSampleLevel(aurora_noise, aurora_sampler, vec2f(turn * TILES.x + aurora_u.drift.x * 0.2, away / ACROSS.x), 0.0);
  let folds = textureSampleLevel(aurora_noise, aurora_sampler, vec2f(turn * TILES.y + aurora_u.drift.x, away / ACROSS.y + 0.37), 0.0);
  // Curls are carried along by the folds, which rolls some of them up.
  let curls = textureSampleLevel(aurora_noise, aurora_sampler,
    vec2f(turn * TILES.z + aurora_u.drift.y + 0.05 * folds.g, away / ACROSS.z + 0.05 * folds.b), 0.0);
  let level = away + 90.0 * broad.r + (14.0 + 26.0 * wild) * folds.r
    + (2.0 + 9.0 * wild) * curls.r * (1.0 - smoothstep(4.0, 12.0, footprint));
  return Sample(height, turn, away, level, night);
}

// Integral over the level of what is across one curtain: 1 in its middle, thinning to both sides.
fn across(level: f32, width: f32) -> f32 {
  return sign(level) * width * (1.0 - exp(-abs(level) / width));
}

fn lightAt(height: f32, hardness: f32) -> vec3f {
  let x = sqrt(saturate((height - BOTTOM) / (TOP - BOTTOM)));
  return textureSampleLevel(aurora_table, aurora_edge, vec2f(x, (clamp(hardness, 0.0, 1.0) * ${ENERGIES_1} + 0.5) / ${ENERGIES}), 0.0).rgb;
}

// Light of the step from one sample to the next, `length` km.
fn stepLight(a: Sample, b: Sample, length: f32, footprint: f32) -> vec3f {
  if (min(a.night, b.night) <= 0.0 || max(a.level, b.level) > 1e5) { return vec3f(0.0); }
  let wild = aurora_u.activity;
  let height = 0.5 * (a.height + b.height);
  // Around the seam at noon the turns jump by one.
  var ahead = b.turn - a.turn;
  ahead -= round(ahead);
  let middle = a.turn + 0.5 * ahead;
  let night = 0.5 * (a.night + b.night);
  // How strongly each of four curtains shines, along the oval.
  let strengths = textureSampleLevel(aurora_noise, aurora_sampler, vec2f(middle * 5.0 - aurora_u.drift.x * 0.6, 0.5 + 0.03 * aurora_u.drift.w), 0.0);
  // Most light gathers in the curtains; the rest is a veil, in patches on the morning side.
  let morning = saturate(0.5 + 0.7 * sin(2.0 * PI * middle));
  var patches = 1.0;
  if (morning > 0.05) {
    patches = textureSampleLevel(aurora_noise, aurora_sampler, vec2f(middle * PATCH_TILES + aurora_u.drift.w, 0.5 * (a.away + b.away) / 1000.0), 0.0).g;
  }
  let level = 0.5 * (a.level + b.level) + 0.5 * SPACING;
  var sum = lightAt(height, 0.25) * (0.006 + 0.01 * wild) * exp(-level * level / (2.0 * 85.0 * 85.0))
    * mix(1.0, saturate(0.45 + 1.1 * patches), morning) * length;
  let width = max(WIDTH, 0.4 * footprint);
  let rise = b.level - a.level;
  let usual = (1.0 - smoothstep(0.8, 3.0, footprint)) * (0.35 + 0.55 * wild);
  for (var k = 0; k < 4; k++) {
    let at = SPACING * (f32(k) - 2.0);
    let share = smoothstep(-0.35 - 0.5 * wild, 0.45, strengths[k]);
    if (share <= 0.0) { continue; }
    let d0 = a.level - at;
    let d1 = b.level - at;
    // The mean over the step of the light across the curtain, as if the level rose evenly.
    var mean = exp(-0.5 * abs(d0 + d1) / width);
    if (abs(rise) > 0.05 * width) { mean = (across(d1, width) - across(d0, width)) / rise; }
    if (mean < 1e-4) { continue; }
    // Where it is crossed, or comes closest; a step that runs along it is lit all over.
    let steep = smoothstep(0.5, 2.5, abs(rise) / width);
    let cross_ = mix(0.5, saturate(-d0 / select(rise, 1e-6, abs(rise) < 1e-6)), steep);
    // How far around the oval the lit part of the step goes, over which the rays run together.
    let run = abs(ahead) * 14000.0 * min(1.0, 2.0 * width / max(abs(rise), 1e-3));
    let rays = usual * (1.0 - smoothstep(0.8, 3.0, run));
    let turn = a.turn + ahead * cross_;
    let ray = textureSampleLevel(aurora_noise, aurora_sampler, vec2f(turn * RAY_TILES + aurora_u.drift.z, 0.13 + 0.23 * f32(k) + 0.02 * aurora_u.drift.w), 0.0);
    let hardness = 0.25 + 0.65 * wild * share + 0.06 * ray.g * rays;
    let glow = mix(1.0, 2.2 * pow(saturate(0.5 + 0.62 * ray.r), 2.5), rays);
    // Rays reach up higher than the curtain between them.
    sum += lightAt(mix(a.height, b.height, cross_) , hardness) * (mean * share * share * glow * (WIDTH / width) * length);
  }
  return sum * night;
}

// `start` and `end` are measured from the point of the ray closest to the planet's middle.
fn march(origin: vec3f, dir: vec3f, along: f32, start: f32, end: f32, first: f32) -> vec3f {
  if (end - start < 0.01) { return vec3f(0.0); }
  let middle = origin + dir * (0.5 * (start + end) - along);
  if (abs(dot(normalize(middle), aurora_u.pole)) < 0.5) { return vec3f(0.0); }
  let oval = ovalAt(middle);
  let off = atan2(length(cross(normalize(middle), oval.centre)), dot(normalize(middle), oval.centre)) - aurora_u.radius;
  if (abs(off) * RADIUS > 0.55 * (end - start) + REACH + 60.0) { return vec3f(0.0); }
  var s = start;
  var here = sampleAt(origin + dir * max(s - along, 0.0), oval, max(s - along, 0.0) * aurora_u.pixel);
  var sum = vec3f(0.0);
  for (var i = 0; i < STEPS; i++) {
    let left = end - s;
    if (left < 0.01) { break; }
    var step = 60.0;
    if (here.level > 1e5) {
      // Up to where the oval begins.
      step = max(step, abs(here.away) - REACH);
    } else {
      // As far as a curtain may be, and short where the light changes with the height.
      let k = clamp(round(here.level / SPACING), -2.0, 1.0);
      let least = max(2.0, 1.5 * max(s - along, 0.0) * aurora_u.pixel);
      let climb = abs(dot(origin + dir * (s - along), dir)) / (RADIUS + here.height);
      step = min(clamp(0.5 * abs(here.level - SPACING * k), least, 45.0), (5.0 + 0.12 * (here.height - BOTTOM)) / max(climb, 0.05));
    }
    if (i == 0) { step *= first; }
    // It has to arrive with the steps that are left.
    step = min(max(step, left / f32(STEPS - i)), left);
    let next = sampleAt(origin + dir * max(s + step - along, 0.0), oval, max(s + step - along, 0.0) * aurora_u.pixel);
    sum += stepLight(here, next, step, max(s - along, 0.0) * aurora_u.pixel);
    here = next;
    s += step;
  }
  return sum;
}

struct Light {
  // Before the ray comes closest to the planet, so in front of ground and clouds; and after it.
  @location(0) front: vec4f,
  @location(1) behind: vec4f,
}

@fragment
fn aurora_fs(@builtin(position) position: vec4f) -> Light {
  let uv = position.xy / aurora_u.size;
  let p = frame.invViewProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 1.0, 1.0);
  let dir = normalize(p.xyz / p.w);
  let radius = frame.camRadius * 0.001;
  let origin = frame.camUp * radius;
  let along = radius * dot(frame.camUp, dir);
  let nearest = radius * length(cross(frame.camUp, dir));
  var out = Light(vec4f(0.0), vec4f(0.0));
  // Each pixel of four begins elsewhere in a step, or steps would show as ripples; the composite takes the mean of four.
  let q = vec2u(position.xy) % 2u;
  let first = 0.25 + 0.25 * f32((q.x ^ q.y) * 2u + q.y);
  let top = RADIUS + TOP;
  if (nearest >= top) { return out; }
  let st = sqrt((top - nearest) * (top + nearest));
  let low = RADIUS + BOTTOM;
  var sb = 0.0;
  if (nearest < low) { sb = sqrt((low - nearest) * (low + nearest)); }
  if (along < -sb) { out.front = vec4f(march(origin, dir, along, max(-st, along), -sb, first) * aurora_u.brightness, 1.0); }
  if (along >= 0.0 || nearest > RADIUS) { out.behind = vec4f(march(origin, dir, along, max(sb, along), st, first) * aurora_u.brightness, 1.0); }
  return out;
}

// The noise, once: gradient noise that repeats after 16 cells.
fn hashed(cell: vec2i, layer: i32) -> f32 {
  var v = vec3u(vec2u(((cell % 16) + 16) % 16), u32(layer)) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return f32(v.x >> 8u) / 16777216.0 * 2.0 * PI;
}

fn gradient(cell: vec2i, layer: i32, f: vec2f) -> f32 {
  let turn = hashed(cell, layer);
  return dot(vec2f(cos(turn), sin(turn)), f);
}

@fragment
fn aurora_makeNoise(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let p = position.xy / 16.0;
  let cell = vec2i(floor(p));
  let f = fract(p);
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var out: vec4f;
  for (var k = 0; k < 4; k++) {
    out[k] = 1.6 * mix(
      mix(gradient(cell, k, f), gradient(cell + vec2i(1, 0), k, f - vec2f(1.0, 0.0)), w.x),
      mix(gradient(cell + vec2i(0, 1), k, f - vec2f(0.0, 1.0)), gradient(cell + 1, k, f - 1.0), w.x), w.y);
  }
  return out;
}
