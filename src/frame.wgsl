// Group 0, binding 0 in every render pipeline, written by FrameUniforms
// (frame.ts). Prepended to the modules that read it.
struct Frame {
  viewProj: mat4x4f, // camera-relative surface axes to clip
  invViewProj: mat4x4f,
  camUp: vec3f, // unit vector, planet centre to camera
  camRadius: f32, // distance to planet centre; precision is 0.5 m
  sunDir: vec3f, // unit vector, camera to sun
  sunAngularRadius: f32,
  viewport: vec2f,
  time: f32, // wrapped to one hour
  camAltitude: f32, // above sea level, or the foot of the air of a world without one; computed in 64-bit
}
@group(0) @binding(0) var<uniform> frame: Frame;
