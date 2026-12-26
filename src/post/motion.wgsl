// Blur along the way each point has moved on screen since the last frame, by the camera alone. Comes after frame.wgsl.
struct motion_Uniforms {
  lastViewProj: mat4x4f, // last frame's camera-relative axes to its clip
  moved: vec3f, // metres the camera has gone since
  shutter: f32, // share of that motion that the shutter is open for
}

@group(1) @binding(0) var<uniform> motion_u: motion_Uniforms;
@group(1) @binding(1) var motion_sampler: sampler;
@group(1) @binding(2) var motion_image: texture_2d<f32>;
@group(1) @binding(3) var motion_depth: texture_depth_2d;
@group(1) @binding(4) var motion_riding: texture_depth_2d; // of what the camera travels with

override motion_NEAR: f32;

const motion_SAMPLES = 12;
// Longest smear, as a share of the image's height.
const motion_MOST = 0.04;

@vertex
fn motion_fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, 1.0 - f32(i & 2u) * 2.0, 0.0, 1.0);
}

// Seen, and travelling with the camera: nearer than the scene's depth counts too.
fn motion_rides(at: vec2i) -> bool {
  let riding = textureLoad(motion_riding, at, 0);
  return riding > 0.0 && riding >= textureLoad(motion_depth, at, 0) * 0.999;
}

@fragment
fn motion_blur(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(motion_image));
  let uv = position.xy / size;
  let at = vec2i(position.xy);
  let here = textureLoad(motion_image, at, 0);
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let ray = frame.invViewProj[0].xyz * ndc.x + frame.invViewProj[1].xyz * ndc.y + frame.invViewProj[3].xyz;
  if (motion_rides(at)) { return here; }
  let depth = textureLoad(motion_depth, at, 0);
  // The sky is so far that only turning moves it.
  var point = vec4f(ray, 0.0);
  if (depth > 0.0) { point = vec4f(ray * (motion_NEAR / depth) + motion_u.moved, 1.0); }
  let last = motion_u.lastViewProj * point;
  if (last.w <= 0.0) { return here; }
  let lastUv = vec2f(last.x, -last.y) / last.w * 0.5 + 0.5;
  var smear = (uv - lastUv) * motion_u.shutter * size;
  let length = length(smear);
  if (length < 1.0) { return here; }
  smear *= min(1.0, motion_MOST * size.y / length);

  // Shifted by pixel, so that the steps show as grain rather than copies.
  let shift = fract(52.9829189 * fract(dot(position.xy, vec2f(0.06711056, 0.00583715))));
  var sum = vec3f(0.0);
  var taken = 0.0;
  for (var i = 0; i < motion_SAMPLES; i++) {
    let along = (f32(i) + shift) / f32(motion_SAMPLES) - 0.5;
    let from_ = uv + smear * along / size;
    // What rides with the camera does not smear into what passes it.
    if (motion_rides(vec2i(clamp(from_ * size, vec2f(0.0), size - 1.0)))) { continue; }
    sum += textureSampleLevel(motion_image, motion_sampler, from_, 0.0).rgb;
    taken += 1.0;
  }
  if (taken == 0.0) { return here; }
  return vec4f(sum / taken, here.a);
}
