// The wind of src/wind/index.ts on the GPU, which documents the interface. The
// user declares `var<uniform> wind_params: wind_Params` in a group of its own.
// The smooth wind here and in index.ts must stay the same arithmetic.

struct wind_System {
  centre: vec3f,
  inverse_radius: f32,
  travel: vec3f,        // m/s on top of its latitude's wind
  strength: f32,        // negative south of the equator
}
// One scale of the gusts: the lattice cell the camera is in, and where in it.
struct wind_Octave {
  cell: vec3i,
  time_cell: i32,
  part: vec3f,
  time_part: f32,
}
struct wind_Params {
  systems: array<wind_System, ${SYSTEMS}>,
  scale: f32,           // the wind setting, 0 without air
  top: f32,             // metres above the sea where the wind ends
  fair: f32,            // how much the player's start is still spared the systems
  ages: vec2f,          // seconds the gusts of each phase have been carried
  weights: vec2f,
  salts: vec2u,
  octaves: array<wind_Octave, 3>,
}

struct wind_Flow {
  mean: vec3f,
  carry: vec3f,         // what carries the gusts: the mean at 10 m over sea
  gust: f32,            // metres a second of one unit of gust noise
}

const wind_RADIUS = ${RADIUS};
const wind_START = vec3f(${START});

fn wind_flow(d: vec3f, altitude: f32, ground: f32) -> wind_Flow {
  let flat = length(d.xy);
  let lat = degrees(atan2(d.z, flat));
  let a = abs(lat);
  let west = smoothstep(${WEST}, a);
  let polar = smoothstep(${POLAR}, a);
  let u = dot(vec3f(1.0, west, polar), vec3f(${BELTS})) * (1.0 - smoothstep(75.0, 90.0, a));
  let n = -2.5 * tanh(d.z / 0.1) * (1.0 - smoothstep(20.0, 35.0, a));
  let east = vec3f(-d.y, d.x, 0.0) / max(flat, 1e-6);
  let north = vec3f(-d.z * east.y, d.z * east.x, flat);

  let land = smoothstep(0.0, 100.0, ground);
  let above = altitude - max(ground, 0.0);
  let z0 = exp(mix(log(0.0002), log(0.1), land));
  let surface = ${GRADIENT} * log(clamp(above, 1.0, 1000.0) / z0) / log(1000.0 / z0);
  let fade = 1.0 - smoothstep(0.24 * wind_params.top, wind_params.top, altitude);
  let jet = mix(1.5, 2.5, west * (1.0 - polar));
  let belts = mix(surface, jet, smoothstep(1000.0, 10000.0, altitude));
  let stormy = surface * (1.0 - smoothstep(6000.0, 16000.0, altitude));
  let inflow = radians(20.0) * (1.0 - smoothstep(200.0, 2000.0, above));
  let turn = vec2f(cos(inflow), sin(inflow));
  let turn0 = vec2f(cos(radians(20.0)), sin(radians(20.0)));
  let weight = 1.0 - wind_params.fair * (1.0 - smoothstep(0.08, 0.16, distance(d, wind_START)));

  var storm = vec3f(0.0);
  var storm0 = vec3f(0.0);
  var stormness = 0.0;
  for (var i = 0; i < ${SYSTEMS}; i++) {
    let c = wind_params.systems[i].centre;
    let inverse_radius = wind_params.systems[i].inverse_radius;
    let away = distance(d, c) * inverse_radius;
    let strength = wind_params.systems[i].strength * weight;
    if (away >= 2.0 || strength == 0.0) { continue; }
    let x = away / 0.6;
    let ring = exp(0.5 * (1.0 - x * x)) * (1.0 - smoothstep(1.4, 2.0, away));
    let around = cross(c, d);
    let inward = c - d * dot(c, d);
    // The turning speed over the sine of the angle from the centre, which the two vectors carry.
    let k = ${SWIRL} * ring * inverse_radius / 0.6;
    let reach = min(abs(strength), 1.0) * (1.0 - smoothstep(0.6, 2.0, away));
    let travel = wind_params.systems[i].travel;
    let carried = reach * (travel - d * dot(travel, d));
    storm += k * (strength * turn.x * around + abs(strength) * turn.y * inward) + carried;
    storm0 += k * (strength * turn0.x * around + abs(strength) * turn0.y * inward) + carried;
    stormness += reach;
  }

  let trade = 1.0 - smoothstep(1000.0, 5000.0, altitude);
  let mean = ((east * u + north * (n * trade)) * belts + storm * stormy) * fade * wind_params.scale;
  let carry = (east * u + north * n + storm0) * wind_params.scale;
  let intensity = (mix(0.12, 0.18, land) + 0.05 * min(stormness, 1.0)) * (1.0 - 0.75 * smoothstep(500.0, 3000.0, above));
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
