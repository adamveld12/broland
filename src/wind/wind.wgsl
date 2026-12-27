// The wind of src/wind/index.ts on the GPU, which documents the interface. The
// user declares `var<uniform> wind_params: wind_Params` in a group of its own
// and puts `bodyWgsl` before this; the pressure code comes with it. The smooth
// wind here and in index.ts must stay the same arithmetic.

// One scale of the gusts: the lattice cell the camera is in, and where in it.
struct wind_Octave {
  cell: vec3i,
  time_cell: i32,
  part: vec3f,
  time_part: f32,
}
struct wind_Params {
  centres: array<pressure_Centre, ${SYSTEMS}>,
  scale: f32,           // the wind setting, 0 without air
  top: f32,             // metres above the sea where the wind ends
  fair: f32,            // how much the player's start is still spared the systems
  shift: f32,           // degrees north that the pressure's belts lie of their mean
  ages: vec2f,          // seconds the gusts of each phase have been carried
  weights: vec2f,
  salts: vec2u,
  season: f32,          // the season as the land feels it, -1 to 1
  octaves: array<wind_Octave, 3>,
}

struct wind_Flow {
  mean: vec3f,
  carry: vec3f,         // what carries the gusts: the mean at 10 m over sea
  gust: f32,            // metres a second of one unit of gust noise
}

const wind_START = vec3f(${START});

// contrastAt of weather/heat.ts: degrees colder for each degree towards the pole.
fn heat_contrast(z: f32, land: f32, season_land: f32) -> f32 {
  let flat = sqrt(max(0.0, 1.0 - z * z));
  let mean = 92.0 * abs(z);
  let summer = 2.0 * ${SWING_LAND} * abs(z) * land * season_land * sign(z);
  return max(0.0, mean - summer) * flat * radians(1.0);
}

// The balance of the slope's push, the turning and friction: free air over ground that rubs at `rub` 1/s.
fn wind_balance(slope: pressure_Slope, d: vec3f, rub: f32) -> vec3f {
  let push = slope.rise / ${DENSITY};
  return (slope.turn * cross(d, push) - rub * push) / (slope.turn * slope.turn + rub * rub);
}

// Eastward m/s that the contrast of heat adds with height, the thermal wind.
fn wind_thermal(d: vec3f, altitude: f32) -> f32 {
  let f = abs(pressure_spin(d.z));
  let gradient = heat_contrast(d.z, 0.4, wind_params.season) * degrees(1.0) / body_RADIUS;
  let height = clamp(altitude, 1000.0, 11000.0) - 1000.0;
  // Friction stands in where the turning is too weak, and it dies out towards the equator.
  return body_GRAVITY / ${AIR_KELVIN} * gradient * f / (f * f + ${FREE_RUB} * ${FREE_RUB}) * height
    * smoothstep(0.0, 0.26, abs(d.z));
}

fn wind_flow(d: vec3f, altitude: f32, ground: f32) -> wind_Flow {
  let land = smoothstep(0.0, 100.0, ground);
  let above = altitude - max(ground, 0.0);
  let z0 = exp(mix(log(0.0002), log(0.1), land));
  // The log profile, 1 at 1 km above the ground.
  let surface = log(clamp(above, 1.0, 1000.0) / z0) / log(1000.0 / z0);
  let fade = 1.0 - smoothstep(0.24 * wind_params.top, wind_params.top, altitude);
  let weight = 1.0 - wind_params.fair * (1.0 - smoothstep(0.08, 0.16, distance(d, wind_START)));
  let slope = pressure_slope(d, weight);
  let rub = mix(mix(${SEA_RUB}, ${LAND_RUB}, land), ${FREE_RUB}, smoothstep(200.0, 2000.0, above));
  // The wind of the slope at the ground weakens aloft, where the thermal wind takes over.
  let low = 1.0 - 0.5 * smoothstep(1000.0, 10000.0, altitude);
  let east = vec3f(-d.y, d.x, 0.0) / max(length(d.xy), 1e-6);

  let mean = (wind_balance(slope, d, rub) * low + east * wind_thermal(d, altitude)) * surface * fade * wind_params.scale;
  let carry = wind_balance(slope, d, ${SEA_RUB}) * (wind_params.scale / ${GRADIENT});
  let intensity = (mix(0.12, 0.18, land) + 0.05 * slope.storm) * (1.0 - 0.75 * smoothstep(500.0, 3000.0, above));
  return wind_Flow(mean, carry, intensity * length(mean) * ${NORM});
}

fn wind_hash(cell: vec3i, t: i32, salt: u32) -> vec3f {
  var h = (bitcast<u32>(cell.x) * 0x8da6b343u) ^ (bitcast<u32>(cell.y) * 0xd8163841u)
    ^ (bitcast<u32>(cell.z) * 0xcb1ab31fu) ^ (bitcast<u32>(t) * 0x165667b1u) ^ salt;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 13u)) * 0x297a2d39u;
  h = h ^ (h >> 16u);
  return vec3f((vec3u(h) >> vec3u(0u, 10u, 20u)) & vec3u(1023u)) / 511.5 - 1.0;
}

// Value noise on a lattice of space and time, -1 to 1 in each component.
fn wind_noise(x: vec3f, cell: vec3i, time_part: f32, time_cell: i32, salt: u32) -> vec3f {
  let base = floor(x);
  let at = cell + vec3i(base);
  let f = x - base;
  let s = f * f * (3.0 - 2.0 * f);
  let st = time_part * time_part * (3.0 - 2.0 * time_part);
  var sum = vec3f(0.0);
  for (var i = 0u; i < 16u; i++) {
    let step = vec3u(i, i >> 1u, i >> 2u) & vec3u(1u);
    let w = select(1.0 - s, s, step == vec3u(1u));
    let later = i >> 3u;
    sum += w.x * w.y * w.z * select(1.0 - st, st, later == 1u)
      * wind_hash(at + vec3i(step), time_cell + i32(later), salt);
  }
  return sum;
}

fn wind_turbulence(flow: wind_Flow, d: vec3f, altitude: f32, offset: vec3f, ground: f32) -> vec3f {
  if (flow.gust <= 0.0) { return vec3f(0.0); }
  var sum = vec3f(0.0);
  for (var k = 0; k < 2; k++) {
    let weight = wind_params.weights[k];
    if (weight <= 0.0) { continue; }
    let moved = offset - flow.carry * wind_params.ages[k];
    for (var o = 0; o < 3; o++) {
      let octave = wind_params.octaves[o];
      let cells = array<f32, 3>(${CELLS});
      let amplitudes = array<f32, 3>(${AMPLITUDES});
      sum += weight * amplitudes[o] * wind_noise(octave.part + moved / cells[o], octave.cell, octave.time_part,
        octave.time_cell, wind_params.salts[k] ^ (u32(o) * 0x632be5abu));
    }
  }
  let gust = sum * (flow.gust / length(wind_params.weights));
  // Less up and down than sideways, and none of that at the ground.
  let upward = 0.4 * smoothstep(0.0, 30.0, altitude - max(ground, 0.0));
  return gust - d * (dot(gust, d) * (1.0 - upward));
}

fn wind_mean_over(d: vec3f, altitude: f32, ground: f32) -> vec3f {
  return wind_flow(d, altitude, ground).mean;
}

fn wind_mean(d: vec3f, altitude: f32) -> vec3f {
  return wind_flow(d, altitude, 0.0).mean;
}

fn wind_gust(d: vec3f, altitude: f32, offset: vec3f, ground: f32) -> vec3f {
  return wind_turbulence(wind_flow(d, altitude, ground), d, altitude, offset, ground);
}

fn wind_at(d: vec3f, altitude: f32, offset: vec3f, ground: f32) -> vec3f {
  let flow = wind_flow(d, altitude, ground);
  return flow.mean + wind_turbulence(flow, d, altitude, offset, ground);
}
