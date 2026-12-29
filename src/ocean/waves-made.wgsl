// The waves that hulls and splashes make, at a point: what wake.wgsl draws into the
// window of the water and what src/sim/probe.wgsl reads for things that float.
//
// Behind a hull they are Kelvin's ship waves: the stationary phase of a point source on
// deep water, one at the bow and a negative one at the stern, added with their phases,
// so that the two strengthen or cancel each other as speed changes their length. They
// are evaluated in coordinates along the hull's track, so that they need no history of
// their own and look the same at any frame rate. A splash is the same for a source at
// one place and moment: waves of length 8πr²/gt² at distance r after t seconds.

const made_TAU = 6.283185307;
// Metres a texel of the window, under which waves are faded out.
const made_TEXEL = ${TEXEL};
// Metres of height within which a hull and water are in the same water.
const made_LEVEL = ${LEVEL}.0;
// Seconds for which a track keeps its waves.
const made_TRAIL = ${TRAIL}.0;
// Waves die of viscosity, the short ones first: 2νk² for their height, and k√(νω/2)/2 more
// under the film of a sea's surface (Lamb; Jeschke and others 2018, section 6.1). The first
// ν is that of the sea's own turbulence: with water's alone every wave would last minutes.
const made_EDDY_VISCOSITY = 2e-3;
const made_VISCOSITY = 1e-6;
// Height of the waves over v²/g, for a beam of 4 m.
const made_HEIGHT = 0.16;
// Foam on the crests of the V: more than a yacht breaks, to show it from high above.
const made_ARM_FOAM = 0.45;

// Share of a wave of wavenumber k that is left after `age` seconds.
fn made_damping(k: f32, age: f32) -> f32 {
  let rate = 2.0 * made_EDDY_VISCOSITY * k * k + 0.5 * k * sqrt(0.5 * made_VISCOSITY * sqrt(body_GRAVITY * k));
  return exp(-rate * age);
}

// One source's waves, x metres behind it and y abeam, as height and its slopes backwards and abeam.
fn made_kelvin(x: f32, y: f32, v: f32, age: f32, length: f32, amplitude: f32) -> vec3f {
  if (x <= -1.0) { return vec3f(0.0); }
  let k0 = body_GRAVITY / (v * v);
  let ahead = max(x, 0.0);
  let abeam = abs(y);
  // Past the cusp line, 19.5 degrees off the track, the waves die out.
  let cusp = ahead / 2.828427;
  let beyond = max(abeam - cusp, 0.0) / (0.06 * ahead + 1.5);
  let outside = exp(-beyond * beyond);
  if (outside < 0.01) { return vec3f(0.0); }
  let inner = clamp(abeam, 1e-3, max(cusp, 1e-3));
  let root = sqrt(max(ahead * ahead - 8.0 * inner * inner, 0.0));
  // tan of the two directions of wave that are in phase here: across the track, and fanning out.
  let tangents = vec2f(2.0 * inner / max(ahead + root, 1e-3), (ahead + root) / (4.0 * inner));
  let start = smoothstep(-1.0, 1.0 + 0.2 * length, x);
  let spread = length / (length + ahead);
  // Both kinds of wave pile up along the cusp line, which draws the V.
  let near = (abeam - cusp) / (0.06 * ahead + 1.5);
  let strength = vec2f(0.8 * sqrt(spread), pow(spread, 0.33)) * (1.0 + exp(-near * near));
  var sum = vec3f(0.0);
  for (var i = 0; i < 2; i++) {
    let t = tangents[i];
    let c = sqrt(1.0 + t * t);
    let k = k0 * c * c;
    // Waves too short for the window's texels.
    let seen = smoothstep(2.5 * made_TEXEL, 5.0 * made_TEXEL, made_TAU / k);
    if (seen <= 0.0) { continue; }
    let phase = k0 * (ahead - inner * t) * c + select(0.125, -0.125, i == 1) * made_TAU;
    let a = amplitude * strength[i] * seen * outside * start * made_damping(k, age);
    let gradient = -a * sin(phase) * k0 * c;
    sum += vec3f(a * cos(phase), gradient, -gradient * t * sign(y));
  }
  return sum;
}

// The wake `behind` metres behind a hull's middle along its track and `abeam` to starboard,
// where it passed `age` seconds ago at v m/s. `strength` scales waves and foam.
// Returns height, its slopes backwards and abeam, and foam.
fn made_trail(behind: f32, abeam: f32, v: f32, age: f32, length: f32, beam: f32, strength: vec2f) -> vec4f {
  var waves = vec3f(0.0);
  let speed = max(v, 0.3);
  let late = 1.0 - smoothstep(0.7 * made_TRAIL, made_TRAIL, age);
  // A wave's steepness hardly depends on speed: its height goes as its length.
  let amplitude = min(made_HEIGHT * speed * speed / body_GRAVITY * sqrt(beam / 4.0), 0.09 * beam)
    * smoothstep(0.5, 2.0, v) * late * strength.x;
  if (amplitude > 1e-4) {
    waves = made_kelvin(behind + 0.45 * length, abeam, speed, age, length, amplitude)
      - 0.55 * made_kelvin(behind - 0.45 * length, abeam, speed, age, length, amplitude);
  }

  // The churned water behind the stern, spreading and dying over tens of seconds.
  let aft = behind - 0.4 * length;
  var foam = 0.0;
  if (aft > -2.0) {
    let half = beam * 0.32 + 0.22 * sqrt(max(aft, 0.0));
    let core = 1.0 - smoothstep(0.35, 1.25, abs(abeam) / half);
    foam = core * smoothstep(-2.0, 1.0, aft) * smoothstep(0.4, 3.0, v) * exp(-age / 16.0)
      * (0.55 + 0.45 * exp(-age / 3.0));
  }
  // The crests along the V break a little near a hull under way.
  let arm = (abs(abeam) - 0.34 * (behind + 0.45 * length) - 0.25 * beam) / (1.0 + 0.03 * max(behind, 0.0));
  let crest = saturate(waves.x / max(amplitude, 1e-4));
  foam = max(foam, made_ARM_FOAM * crest * smoothstep(1.5, 4.0, v) * exp(-arm * arm / 3.0) * exp(-age / 8.0)
    * smoothstep(-0.45 * length, -0.2 * length, behind));
  return vec4f(waves, foam * late * strength.y);
}

// Around a hull, `local` metres forward and to starboard of its middle: the bow wave of one under
// way, and the rings of one that rolls or heaves. `time` is the rings' phase.
// Returns height, its slopes forward and to starboard, and foam.
fn made_near(local: vec2f, v: f32, stir: f32, time: f32, length: f32, beam: f32, strength: vec2f) -> vec4f {
  let size = 0.5 * vec2f(length, beam);
  // Metres outside the waterline, taken as rounded off along its longer side, and the way out.
  let half = min(size.x, size.y);
  let off = local - clamp(local, half - size, size - half);
  let gap = sqrt(dot(off, off));
  let d = gap - half;
  let out = off / max(gap, 1e-5);
  let q = local / size;
  let fore = smoothstep(-0.1, 0.9, q.x / max(sqrt(dot(q, q)), 1e-3));

  let hump = min(0.018 * v * v, 0.1 * beam) * fore;
  let w = (d - 0.5) / 0.9;
  let bow = hump * exp(-w * w);
  var height = bow;
  var slope = -2.0 * w / 0.9 * bow;

  // Waves 2.2 m long on their way out.
  let k = made_TAU / 2.2;
  let ring = stir * exp(-max(d, 0.0) / 4.0) * smoothstep(-0.3, 0.6, d) * (1.0 - smoothstep(8.0, 12.0, d));
  let phase = k * d - time;
  height += ring * cos(phase);
  slope -= ring * sin(phase) * k;

  let spray = (d - 0.35) / 0.7;
  let foam = smoothstep(2.2, 4.5, v) * fore * fore * exp(-spray * spray) * step(0.0, d + 0.4);
  return vec4f(vec3f(height, slope * out) * strength.x, foam * strength.y);
}

// `r` metres from a splash of this radius and height, `t` seconds after it.
// Returns height, its slope outwards, and foam.
fn made_splash(r: f32, t: f32, radius: f32, height: f32) -> vec3f {
  if (t <= 0.0) { return vec3f(0.0); }
  let at = max(r, 0.3 * radius);
  let k = body_GRAVITY * t * t / (4.0 * at * at);
  // Most of its waves are about as long as three of its radii: the longer run ahead,
  // the shorter stay behind.
  let spectrum = log(max(k * radius / 2.0, 1e-4)) / 1.2;
  let life = exp(-t / (3.0 + radius)) * (1.0 - smoothstep(6.0 + 3.0 * radius, 8.0 + 4.0 * radius, t));
  let a = height * sqrt(radius / (at + radius)) * exp(-spectrum * spectrum) * life * made_damping(k, t)
    * smoothstep(2.5 * made_TEXEL, 5.0 * made_TEXEL, made_TAU / k);
  let phase = k * at;
  var h = a * cos(phase);
  var slope = select(0.0, a * sin(phase) * k, r > 0.3 * radius);
  // The hollow and the column where it went in, gone in a second.
  let q = r / radius;
  let column = height * exp(-q * q - 3.0 * t) * cos(sqrt(2.0 * body_GRAVITY / radius) * t);
  h += column;
  slope -= 2.0 * q / radius * column;
  // Foam where it struck, and a thinning ring on the first crest.
  let core = exp(-q * q / (1.0 + t) - t / 2.5);
  return vec3f(h, slope, min(1.0, 1.2 * core) * smoothstep(0.0, 0.1, t));
}
