// The weather at a list of points, for scripts/render-maps.ts. Follows bodyWgsl and
// precipitation.wgsl, whose own functions give every number.

@group(0) @binding(0) var<uniform> precip_params: precip_Params;
@group(0) @binding(1) var precip_weather: texture_cube<f32>;
@group(0) @binding(2) var precip_climate: texture_cube<f32>;
@group(0) @binding(3) var precip_history: texture_cube<f32>;
@group(0) @binding(4) var precip_sampler: sampler;
// Direction in surface axes and height.
@group(0) @binding(5) var<storage, read> points: array<vec4f>;
struct Result {
  fall: vec4f,    // mm/h at the ground, mm/h as the mean over tens of km, flashes a minute within 10 km, unused
  sky: vec4f,     // cloud cover, type, cirrus, base
}
@group(0) @binding(6) var<storage, read_write> results: array<Result>;

@compute @workgroup_size(64)
fn sample_points(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&points)) { return; }
  let point = points[id.x];
  let d = point.xyz;
  let weather = precip_weather_at(d);
  let q = precip_wind_coords(d);
  results[id.x] = Result(
    vec4f(precip_rate(d, point.w), precip_reach(precip_mean(q, weather), weather, point.w), precip_lightning(d), 0.0),
    weather);
}
