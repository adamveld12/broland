// Rain, snow, lightning and the ground they leave behind, of src/precipitation/index.ts,
// which documents the interface. The user declares these in a group of its own:
//   var<uniform> precip_params: precip_Params;
//   var precip_weather: texture_cube<f32>;
//   var precip_climate: texture_cube<f32>;
//   var precip_history: texture_cube<f32>;
//   var precip_sampler: sampler;    // linear
// `d` is a unit direction in surface axes and `height` metres above the sea.
// Follows heat.wgsl, which Precipitation's `wgsl` carries with it.

struct precip_Params {
  spin: vec2f,          // cos and sin from wind to surface coordinates
  warm: f32,            // degrees above normal
  present: f32,         // 0 without clouds
  evolve: f32,          // how far the showers have changed, in noise cells
  humid: f32,           // -1 very dry, 1 very humid
  falling: f32,         // mm/h of rain at the camera, and the seconds of its rings: see src/fall/
  ripple: f32,
  season: vec2f,        // land's and sea's, -1 to 1: see heat.wgsl
}


// The weather map lies in wind coordinates.
fn precip_wind_coords(d: vec3f) -> vec3f {
  let s = precip_params.spin;
  return vec3f(s.x * d.x + s.y * d.y, s.x * d.y - s.y * d.x, d.z);
}

fn precip_weather_at(d: vec3f) -> vec4f {
  return textureSampleLevel(precip_weather, precip_sampler, precip_wind_coords(d), 0.0);
}

// The day's mean, so that lying snow does not melt and return every day. The
// season is land's, as that is where snow and ice lie.
fn precip_temperature(d: vec3f, height: f32) -> f32 {
  return textureSampleLevel(precip_climate, precip_sampler, d, 0.0).r * 100.0 - 50.0
    + heat_season(d.z, 1.0, precip_params.season)
    - 0.0065 * clamp(height, 0.0, 11000.0) + precip_params.warm;
}

// Share of what falls that is snow: all below 0.5 C, sleet up to 2 C.
fn precip_snow_of(temperature: f32) -> f32 {
  return 1.0 - smoothstep(0.5, 2.0, temperature);
}

fn precip_snow_share(d: vec3f, height: f32) -> f32 {
  return precip_snow_of(precip_temperature(d, height));
}

fn precip_hash(cell: vec3i) -> f32 {
  var h = (bitcast<u32>(cell.x) * 0x8da6b343u) ^ (bitcast<u32>(cell.y) * 0xd8163841u) ^ (bitcast<u32>(cell.z) * 0xcb1ab31fu);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 13u)) * 0x297a2d39u;
  return f32(h >> 16u) / 65535.0;
}

fn precip_noise(p: vec3f) -> f32 {
  let base = vec3i(floor(p));
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  var sum = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let step = vec3u(i, i >> 1u, i >> 2u) & vec3u(1u);
    let w = select(1.0 - s, s, step == vec3u(1u));
    sum += w.x * w.y * w.z * precip_hash(base + vec3i(step));
  }
  return sum;
}

// Metres in wind coordinates, shifted so that showers change as they go.
fn precip_moved(q: vec3f) -> vec3f {
  return q * body_RADIUS + precip_params.evolve * vec3f(2400.0, 4100.0, 5300.0);
}

// The most that a weather sample lets fall, mm/h: x steadily from thick sheets,
// y in showers from towers. Thin and broken cloud gives nothing, and a sheet
// rains only in parts some hundred kilometres across, larger the thicker it is:
// the thickest lie around lows and in the equator's belt, where air rises.
fn precip_supply(q: vec3f, weather: vec4f) -> vec2f {
  if (weather.r <= 0.72) { return vec2f(0.0); }
  let deep = smoothstep(0.62, 0.95, weather.g);
  let sheet = smoothstep(0.72, 1.0, weather.r);
  let wide = precip_noise(precip_moved(q) / 150000.0);
  let steady = (0.2 * smoothstep(0.72, 0.8, weather.r) + 2.6 * sheet * sheet) * (1.0 - deep) * smoothstep(0.46, 0.66, wide + 0.12 * sheet);
  let showers = 30.0 * deep * smoothstep(0.72, 0.97, weather.r);
  return vec2f(steady, showers) * precip_params.present;
}

// The mean over a few tens of kilometres, mm/h, with the showers averaged out.
fn precip_mean(q: vec3f, weather: vec4f) -> f32 {
  return dot(precip_supply(q, weather), vec2f(${STEADY_SHARE}, ${SHOWER_SHARE}));
}

// Rain at a place from its weather sample, mm/h, with showers a few kilometres wide.
fn precip_local(q: vec3f, weather: vec4f) -> f32 {
  let supply = precip_supply(q, weather);
  if (supply.x + supply.y <= 0.0) { return 0.0; }
  let p = precip_moved(q);
  let n = 0.65 * precip_noise(p / 11000.0) + 0.35 * precip_noise(p.yzx / 3700.0);
  return supply.x * smoothstep(0.25, 0.55, n) + supply.y * pow(smoothstep(0.52, 0.85, n), 1.5);
}

// What is left at a height of `rate` in the cloud, mm/h: nothing above it, and
// below it less the drier the air and the longer the fall, until light rain over
// a desert never lands. The air is drier by 8 degrees for each km below the base.
fn precip_reach(rate: f32, weather: vec4f, height: f32) -> f32 {
  let base = 1200.0 + 4800.0 * weather.a;
  let fall = max(base - height, 0.0) / 1000.0;
  return max(rate - 0.16 * fall * fall * sqrt(rate), 0.0) * (1.0 - smoothstep(base, base + 1000.0, height));
}

// What falls, mm of water an hour.
fn precip_rate(d: vec3f, height: f32) -> f32 {
  let weather = precip_weather_at(d);
  return precip_reach(precip_local(precip_wind_coords(d), weather), weather, height);
}

// Flashes a minute within 10 km: tall towers with heavy rain alone.
fn precip_lightning(d: vec3f) -> f32 {
  let weather = precip_weather_at(d);
  return 8.0 * smoothstep(0.85, 0.99, weather.g) * smoothstep(2.0, 5.0, precip_mean(precip_wind_coords(d), weather));
}

// x: how wet the ground is, 0 to 1. y: fresh snow lying on it, cm.
fn precip_ground(d: vec3f, height: f32) -> vec2f {
  let past = textureSampleLevel(precip_history, precip_sampler, d, 0.0);
  let temperature = precip_temperature(d, height);
  let snow = precip_snow_of(temperature);
  // Fallen water, mm, of the last day and of the three before, which melt by
  // degree-days: 4 mm a day for each degree above freezing. A mm is a cm of snow.
  let fallen = vec2f(past.g * past.g, past.b * past.b) * ${DEPTH_SPAN};
  let lying = max(fallen * snow - 4.0 * max(temperature, 0.0) * vec2f(0.5, 2.5), vec2f(0.0));
  // The rain of this moment is left to the next repaint: its noise costs too much
  // for every blade of grass.
  return vec2f(past.r * (1.0 - snow) * precip_params.present, lying.x + 0.7 * lying.y);
}

// x: mm of water an hour, y: share that is snow, z: wetness, w: fresh snow, cm.
fn precip_at(d: vec3f, height: f32) -> vec4f {
  return vec4f(precip_rate(d, height), precip_snow_share(d, height), precip_ground(d, height));
}
