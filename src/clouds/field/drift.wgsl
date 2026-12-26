// How the wind at one height differs from the turning of wind coordinates, in
// those coordinates and m/s, over a cube of directions in them. Follows
// wind.wgsl and noise.wgsl.

struct Job {
  spin: vec2f,          // cos and sin from wind to surface coordinates
  altitude: f32,
  layer: u32,           // of the cube's first face
  frame: f32,           // m/s of the turning at the equator
}
@group(0) @binding(0) var<uniform> wind_params: wind_Params;
@group(0) @binding(1) var<uniform> job: Job;
@group(0) @binding(2) var out: texture_storage_2d_array<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn drift(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / f32(textureDimensions(out).x) * 2.0 - 1.0;
  let q = face_dir(id.z, uv.x, uv.y);
  let c = job.spin.x;
  let s = job.spin.y;
  let w = wind_mean(vec3f(c * q.x - s * q.y, s * q.x + c * q.y, q.z), job.altitude);
  let turned = vec3f(c * w.x + s * w.y, c * w.y - s * w.x, w.z);
  textureStore(out, id.xy, job.layer + id.z, vec4f(turned - job.frame * vec3f(-q.y, q.x, 0.0), 0.0));
}
