// The pressure of pressure.ts, with the same arithmetic. The user declares
// `wind_params`, whose `centres` and `shift` are read here.

struct pressure_Centre {
  centre: vec3f,
  inverse_reach: f32,   // one over how far it reaches, in planet radii
  depth: f32,           // hPa in the middle
  spin: f32,            // how fast the planet turns the wind there, 1/s, positive
  side: f32,            // the hemisphere's sign
  storm: f32,           // 1 if it counts as a storm
}

struct pressure_Slope {
  rise: vec3f,          // Pa/m along the ground
  turn: f32,            // 1/s: the planet's turning and that around centres; negative in the south
  storm: f32,           // 0 to 1
}

const pressure_BELTS = array<vec3f, ${BELT_COUNT}>(${PRESSURE_BELTS});

fn pressure_belt(b: vec3f, latitude: f32) -> f32 {
  let x = (latitude - b.y) / b.z;
  return b.x * exp(-min(x * x, 60.0));
}

// hPa for each degree north.
fn pressure_belt_slope(b: vec3f, latitude: f32) -> f32 {
  return -2.0 * (latitude - b.y) * pressure_belt(b, latitude) / (b.z * b.z);
}

fn pressure_spin(z: f32) -> f32 {
  return ${SPIN} * z;
}

// The slope at `d`, with the centres at `weight` of their depth.
fn pressure_slope(d: vec3f, weight: f32) -> pressure_Slope {
  let flat = max(length(d.xy), 1e-6);
  // The belts stay where they are at the poles, so that there is no kink there.
  let latitude = degrees(atan2(d.z, flat)) - wind_params.shift * length(d.xy);
  var fall = pressure_belt_slope(pressure_BELTS[0], latitude);
  for (var b = 1; b < ${BELT_COUNT}; b++) {
    fall += pressure_belt_slope(pressure_BELTS[b], latitude) - pressure_belt_slope(pressure_BELTS[b], -latitude);
  }
  // Pa/m towards the north.
  let north = 100.0 * degrees(fall) / body_RADIUS * (1.0 + radians(wind_params.shift) * d.z);
  var rise = vec3f(-d.z * d.xy / flat, flat) * north;
  var fast = 0.0;
  var slow = 0.0;
  var storm = 0.0;
  for (var i = 0; i < ${SYSTEMS}; i++) {
    let c = wind_params.centres[i].centre;
    let inverse = wind_params.centres[i].inverse_reach;
    let away = d - c;
    let t = 1.0 - dot(away, away) * inverse * inverse;
    let depth = wind_params.centres[i].depth * weight;
    if (t <= 0.0 || depth == 0.0) { continue; }
    let t2 = t * t;
    // Pa/m for each unit of the way to the centre.
    let push = 1200.0 * depth * t2 * t2 * t * inverse * inverse / body_RADIUS;
    // The way there from the difference, as the two directions are nearly the same close by.
    rise -= push * (away - d * dot(away, d));
    let f = wind_params.centres[i].spin;
    let k = max(-push / (${DENSITY} * body_RADIUS), -0.25 * f * f);
    let around = wind_params.centres[i].side * 2.0 * k / max(f + sqrt(max(f * f + 4.0 * k, 0.0)), 1e-9);
    if (k > 0.0) { fast += around; } else { slow += around; }
    storm += wind_params.centres[i].storm * min(1.0, -depth / 20.0) * t2 * t;
  }
  // Highs change the turning by no more than half of the planet's. Lows keep
  // theirs, also across the equator, where the planet does not turn the wind.
  let spin = pressure_spin(d.z);
  let most = 0.5 * abs(spin);
  let turn = spin + clamp(slow, -most, most) + fast;
  return pressure_Slope(rise, turn, min(1.0, storm));
}
