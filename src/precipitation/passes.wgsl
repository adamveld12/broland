// The compute passes of src/precipitation/index.ts: a band of the ground's history,
// and the values at a list of points. Follows wind.wgsl and precipitation.wgsl.

@group(0) @binding(0) var<uniform> precip_params: precip_Params;
@group(0) @binding(1) var precip_weather: texture_cube<f32>;
@group(0) @binding(2) var precip_climate: texture_cube<f32>;
@group(0) @binding(3) var precip_sampler: sampler;
@group(0) @binding(4) var precip_history: texture_cube<f32>;
@group(0) @binding(5) var<uniform> wind_params: wind_Params;
// Mean height of the ground, as the weather map has it.
@group(0) @binding(6) var relief: texture_cube<f32>;
@group(0) @binding(7) var history_out: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(8) var<uniform> band_at: vec2u;   // first row, face
// Direction in surface axes and height.
@group(0) @binding(9) var<storage, read> points: array<vec4f>;
struct Result {
  fall: vec4f,          // precip_at
  extra: vec4f,         // flashes a minute, temperature, relative humidity, unused
}
@group(0) @binding(10) var<storage, read_write> results: array<Result>;

// Metres above the sea of the wind that carries the weather past.
const CARRIED = ${CARRIED};

// Where the weather that was over `p` some seconds before is now: downwind.
fn downwind(p: vec3f, seconds: f32) -> vec3f {
  let v = wind_mean(p, CARRIED);
  return normalize(p + (v - p * dot(v, p)) * (seconds / precip_RADIUS));
}

// Direction of a cube-map texel in WebGPU's face order.
fn face_direction(face: u32, u: f32, v: f32) -> vec3f {
  var p: vec3f;
  switch face {
    case 0u: { p = vec3f(1.0, -v, -u); }
    case 1u: { p = vec3f(-1.0, -v, u); }
    case 2u: { p = vec3f(u, 1.0, v); }
    case 3u: { p = vec3f(u, -1.0, -v); }
    case 4u: { p = vec3f(u, -v, 1.0); }
    default: { p = vec3f(-u, -v, -1.0); }
  }
  return normalize(p);
}

// Red: wetness. Green and blue: the root of the water fallen in the last day and
// in the three days before, over DEPTH_SPAN mm.
@compute @workgroup_size(8, 8)
fn history(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(history_out).x;
  let texel = id.xy + vec2u(0u, band_at.x);
  let uv = (vec2f(texel) + 0.5) / f32(size) * 2.0 - 1.0;
  let d = face_direction(band_at.y, uv.x, uv.y);
  let height = textureSampleLevel(relief, precip_sampler, d, 0.0).r * 4800.0;
  let temperature = precip_temperature(d, height);
  let moist = clamp(textureSampleLevel(precip_climate, precip_sampler, d, 0.0).g + 0.3 * precip_params.humid, 0.0, 1.0);
  // Hours in which the ground loses most of its water: sooner in warm, dry air.
  let drying = clamp(5.0 * exp((10.0 - temperature) / 20.0) * (0.3 + 1.4 * moist), 1.0, 14.0);

  // Hours ago, and the hours each sample stands for: 12 in fine steps, then days.
  var ago = array<f32, 10>(0.4, 1.5, 3.0, 5.0, 7.5, 10.5, 18.0, 36.0, 60.0, 84.0);
  var span = array<f32, 10>(1.0, 1.25, 1.75, 2.25, 2.75, 3.0, 12.0, 24.0, 24.0, 24.0);
  // Only ground that could hold snow somewhere in the texel looks back for days.
  let count = select(6, 10, precip_temperature(d, height + 2000.0) < 3.0);
  var p = d;
  var before = 0.0;
  var soaked = 0.0;
  var recent = 0.0;
  var older = 0.0;
  for (var i = 0; i < count; i++) {
    p = downwind(p, (ago[i] - before) * 3600.0);
    before = ago[i];
    let rain = precip_mean(precip_wind_coords(p), precip_weather_at(p)) * span[i];
    if (i < 6) { soaked += rain * exp(-ago[i] / drying); }
    if (i < 7) { recent += rain; } else { older += rain; }
  }
  textureStore(history_out, texel, band_at.y,
    vec4f(1.0 - exp(-soaked), sqrt(vec2f(recent, older) / ${DEPTH_SPAN}), 0.0));
}

// Relative humidity, 0 to 1, from the gap between temperature and dew point that
// the weather map puts the cloud base by. The gap closes up to the base, opens
// again above it, and all but closes in rain.
fn humidity(d: vec3f, height: f32, weather: vec4f, temperature: f32, rate: f32) -> f32 {
  let moist = textureSampleLevel(precip_climate, precip_sampler, d, 0.0).g;
  let gap = 10.4 - 6.0 * (moist - 0.65) - 3.0 * (min(weather.r, 0.6) - 0.1) - 4.0 * precip_params.humid;
  let above = clamp(125.0 * gap, 1200.0, 2800.0);
  let ground = 1200.0 + 4800.0 * weather.a - above;
  let here = min(gap * abs(1.0 - max(height - ground, 0.0) / above), 25.0) * (1.0 - 0.85 * smoothstep(0.0, 2.0, rate));
  // Magnus' formula for the pressure of saturated vapour.
  let dew = temperature - here;
  return exp(17.62 * dew / (243.1 + dew) - 17.62 * temperature / (243.1 + temperature));
}

@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&points)) { return; }
  let point = points[id.x];
  let d = point.xyz;
  let weather = precip_weather_at(d);
  let falling = precip_at(d, point.w);
  let temperature = precip_temperature(d, point.w);
  results[id.x] = Result(falling,
    vec4f(precip_lightning(d), temperature, humidity(d, point.w, weather, temperature, falling.x), 0.0));
}
