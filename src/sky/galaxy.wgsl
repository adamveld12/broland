// The Milky Way as it is seen from within, made once into a cube map in the axes
// in which the stars stand still: the light of a disc of stars with spiral arms
// and a bulge, behind clouds of dust that lie in a thinner disc. Lengths in kpc. Put galaxyWgsl of galaxy.ts in front.

const FACE_MIDDLE = array(vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 0.0, -1.0));
const FACE_RIGHT = array(vec3f(0.0, 0.0, -1.0), vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0));
const FACE_DOWN = array(vec3f(0.0, -1.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 0.0, -1.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, -1.0, 0.0));

// Of the sun from the middle, and above the plane.
const SUN = vec2f(8.2, 0.02);
const STEPS = 90;
const FAR = 22.0;
// Extinction of the dust near the sun, per kpc, green light.
const DUST = 0.9;

const REDDENING = vec3f(0.8, 1.0, 1.22);
const SHEETS = array(0.2, 0.35, 0.65, 1.2);

struct Varyings { @builtin(position) position: vec4f, @location(0) @interpolate(flat) face: u32 }

@vertex
fn galaxy_vs(@builtin(vertex_index) i: u32, @builtin(instance_index) face: u32) -> Varyings {
  return Varyings(vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0), face);
}

fn hashed(p: vec3i) -> f32 {
  var v = bitcast<vec3u>(p) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  return f32(v.x >> 8u) / 16777216.0;
}

fn noise(p: vec3f) -> f32 {
  let c = vec3i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hashed(c), hashed(c + vec3i(1, 0, 0)), w.x), mix(hashed(c + vec3i(0, 1, 0)), hashed(c + vec3i(1, 1, 0)), w.x), w.y),
    mix(mix(hashed(c + vec3i(0, 0, 1)), hashed(c + vec3i(1, 0, 1)), w.x), mix(hashed(c + vec3i(0, 1, 1)), hashed(c + vec3i(1, 1, 1)), w.x), w.y), w.z);
}

fn fractal(p: vec3f, octaves: i32) -> f32 {
  var sum = 0.0;
  var size = 0.5;
  var q = p;
  for (var i = 0; i < octaves; i++) {
    sum += size * noise(q);
    size *= 0.55;
    q = q.yzx * 2.03 + 17.3;
  }
  return sum;
}

// 0 between the arms to 1 in one: two pairs that wind out at 12 degrees.
fn arms(p: vec2f, r: f32) -> f32 {
  let turn = atan2(p.y, p.x);
  // Graphics cards may give a cosine a hair below -1, and a power of less than nothing is no number.
  return pow(saturate(0.5 + 0.5 * cos(4.0 * (turn - log(max(r, 0.5)) / 0.2126) + 1.1)), 1.5);
}

@fragment
fn galaxy_fs(in: Varyings) -> @location(0) vec4f {
  let st = in.position.xy / f32(${SIDE}) * 2.0 - 1.0;
  let d = normalize(FACE_MIDDLE[in.face] + FACE_RIGHT[in.face] * st.x + FACE_DOWN[in.face] * st.y);
  let dir = vec3f(dot(d, sky_GALAXY_CENTRE), dot(d, cross(sky_GALAXY_NORTH, sky_GALAXY_CENTRE)), dot(d, sky_GALAXY_NORTH));
  var light = vec3f(0.0);
  var sheets: array<f32, 4>;
  var through = vec3f(1.0);
  var last = 0.0;
  // The clouds of our own arm, which stand higher above the plane from here than
  // all behind them: the great rift. Each is thinner than a step, so they are
  // taken as sheets, or their filaments would run together.
  for (var k = 0; k < 4; k++) {
    let at = dir * SHEETS[k] + vec3f(3.1 * f32(k), 0.0, SUN.y);
    let shape = 0.35 * noise(at * 3.3 + 3.0) + 0.7 * fractal(at * vec3f(6.0, 6.0, 10.0) + 51.0, 7);
    let toMiddle = 0.55 + 0.45 * dir.x;
    sheets[k] = 1.9 * toMiddle * exp(-abs(at.z - 0.025) / 0.07) * pow(smoothstep(0.44, 0.72, shape), 1.4);
  }
  for (var i = 1; i <= STEPS; i++) {
    let x = f32(i) / f32(STEPS);
    let next = FAR * x * x * x;
    let dt = next - last;
    for (var k = 0; k < 4; k++) {
      if (SHEETS[k] >= last && SHEETS[k] < next) { through *= exp(-sheets[k] * REDDENING); }
    }
    // Moved about within its step, or the steps would show as shells.
    let s = last + dt * hashed(vec3i(vec2i(in.position.xy), i + 64 * i32(in.face)));
    last = next;
    let p = vec3f(-SUN.x, 0.0, SUN.y) + dir * s;
    if (abs(p.z) > 3.0) { break; }
    let r = length(p.xy);
    let arm = arms(p.xy, r);
    // The nearest stars are seen one by one.
    var stars = 0.9 * smoothstep(0.1, 1.3, s) * exp(-(r - SUN.x) / 2.6) * exp(-abs(p.z) / 0.21) * (0.7 + 0.6 * arm) * smoothstep(17.0, 12.0, r);
    // Clouds of stars, some 500 light years across.
    if (abs(p.z) < 0.5 && s < 9.0) { stars *= 0.3 + 2.2 * pow(fractal(p * 3.1 + 5.0, 3), 1.5); }
    // The bulge, longer along a bar that points a little past the sun.
    let bar = vec3f(dot(p.xy, vec2f(0.906, -0.423)), dot(p.xy, vec2f(0.423, 0.906)), p.z) / vec3f(1.25, 0.65, 0.55);
    let bulge = 60.0 * exp(-length(bar) * 1.55);
    var dust = 0.0;
    if (abs(p.z) < 0.6) {
      // Filaments and dark clouds, large and small; close by, the great rift among them.
      let clumps = 0.45 * fractal(p * vec3f(1.6, 1.6, 4.0) + 31.0, 2) + 0.78 * fractal(p * vec3f(7.0, 7.0, 11.0) + 11.0, 5);
      let sheet = exp(-abs(p.z + 0.05 * (noise(p * 0.9) - 0.5)) / 0.05) * exp(-(r - SUN.x) / 5.0) * smoothstep(2.0, 4.5, r + 1.5 * exp(-r));
      dust = DUST * sheet * (0.6 + 0.8 * arm) * 9.0 * pow(smoothstep(0.52, 0.84, clumps), 1.5);
    }
    let shed = mix(vec3f(1.0, 0.93, 0.86), vec3f(0.86, 0.94, 1.12), arm) * stars + vec3f(1.12, 0.93, 0.68) * bulge;
    // Hydrogen that young stars light, in the arms.
    let glow = vec3f(1.0, 0.22, 0.3) * 1.2 * smoothstep(0.62, 0.8, fractal(p * 2.6 + 77.0, 3)) * arm * exp(-abs(p.z) / 0.06) * f32(abs(p.z) < 0.3) * exp(-(r - SUN.x) / 5.0);
    let ext = dust * REDDENING;
    light += through * (shed + glow) * dt;
    through *= exp(-ext * dt);
  }
  // Of 1 in the brightest clouds of the band, about.
  light *= 0.35;
  // An eye makes out little of its colours.
  return vec4f(mix(vec3f(dot(light, vec3f(0.2126, 0.7152, 0.0722))), light, 0.55), 1.0);
}
