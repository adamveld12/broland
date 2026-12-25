// How much sunlight reaches the camera's surroundings through the clouds, for
// exposure. Sky's lighting cannot tell the CPU, so it is read back.
struct Frame {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  camUp: vec3f,
  camRadius: f32,
  sunDir: vec3f,
  sunAngularRadius: f32,
  viewport: vec2f,
  time: f32,
  camAltitude: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var sky_cloudMap: texture_2d<f32>;
@group(1) @binding(1) var sky_sampler: sampler;
@group(1) @binding(2) var<uniform> sky_cloud: cloud_Shadow;
@group(1) @binding(3) var<storage, read_write> sky_lit: f32;

// Metres from the camera to the outer samples; one point would flicker.
const sky_SPREAD = 600.0;

@compute @workgroup_size(1)
fn sky_probe() {
  let up = frame.camUp;
  let east = normalize(cross(up, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(up.z) > 0.9)));
  let north = cross(up, east);
  var offsets = array<vec3f, 5>(vec3f(0.0), east, -east, north, -north);
  var lit = 0.0;
  for (var i = 0; i < 5; i++) {
    lit += cloud_shadow(sky_cloudMap, sky_sampler, sky_cloud, offsets[i] * sky_SPREAD, frame.camAltitude);
  }
  sky_lit = lit / 5.0;
}
