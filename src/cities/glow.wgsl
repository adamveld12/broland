// The light that cities send up, for what hangs over them: haze, and the
// undersides of clouds. A map around the camera holds it at the ground, and its
// coarser levels stand for the same light higher up, which has spread by then.
// Put frame.wgsl and bodyWgsl in front.

struct city_Glow {
  // The map is a plane that touches the planet at `up`: its axes, and how far it goes from there to its sides, in radii.
  x: vec3f,
  extent: f32,
  y: vec3f,
  // Metres that a texel covers in the middle.
  texel: f32,
  up: vec3f,
  // 1 while any of it may show.
  on: f32,
  // To the sun; `Frame` has the moon by night.
  sun: vec3f,
}

// What the lamps of a city's middle send up from level ground, in the engine's
// light: some thirty times what the ground throws back of a full moon's, as on the
// Earth, where that is one or two lumens a square metre against 0.05.
const city_LAMPS = 0.8 * vec3f(1.0, 0.6, 0.28);

// Light from below that crosses a level plane at a point `offset` metres from the
// camera and `height` metres up, as a mean over `spread` metres. Of 1 low over the
// middle of a large city.
fn city_glow(map: texture_2d<f32>, samp: sampler, glow: city_Glow, offset: vec3f, height: f32, spread: f32) -> f32 {
  let p = frame.camUp * frame.camRadius + offset;
  let z = dot(p, glow.up);
  if (z <= 0.0) { return 0.0; }
  let at = vec2f(dot(p, glow.x), dot(p, glow.y)) / (z * glow.extent);
  let inside = 1.0 - smoothstep(0.8, 1.0, max(abs(at.x), abs(at.y)));
  if (inside <= 0.0) { return 0.0; }
  let dark = 1.0 - smoothstep(-0.1, 0.0, dot(p, glow.sun) / frame.camRadius);
  let uv = vec2f(0.5 + 0.5 * at.x, 0.5 - 0.5 * at.y);
  // A lamp's light on that plane falls to half at 0.8 heights from the spot above it.
  let level = max(log2(max(max(0.8 * height, spread), 1.0) / glow.texel), 0.0);
  return inside * dark * textureSampleLevel(map, samp, uv, level).r;
}
