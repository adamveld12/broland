// The height windows' results, looked up per pixel. Declares no bindings.

// A square of the plane touching the sphere at `centre`, camera-independent.
struct relief_Window {
  centre: vec3f,
  slot: u32,      // layer of the light map and slice of the texel buffer
  axisU: vec3f,
  spacing: f32,   // metres a texel; 0 while empty
  axisV: vec3f,
}

struct relief_Params {
  windows: array<relief_Window, 4>, // finest first
  strength: f32,                    // 0 from orbit
}

// The light map over `p`, metres from the planet's centre, blended between the
// windows: xy as stored, z the share of the sun that reaches `altitude` metres.
fn relief_sample(map: texture_2d_array<f32>, samp: sampler, params: relief_Params, p: vec3f, altitude: f32) -> vec3f {
  var sum = vec3f(0.0);
  var rest = params.strength;
  for (var k = 0; k < 4 && rest > 0.0; k++) {
    let w = params.windows[k];
    let z = dot(p, w.centre);
    if (w.spacing <= 0.0 || z <= 0.0) { continue; }
    let uv = vec2f(dot(p, w.axisU), dot(p, w.axisV)) * (body_RADIUS / (z * w.spacing * ${SIDE}.0));
    // Fades into the coarser window over the outer eighth.
    let share = rest * saturate((0.49 - max(abs(uv.x), abs(uv.y))) * 16.0);
    if (share <= 0.0) { continue; }
    let light = textureSampleLevel(map, samp, uv + 0.5, w.slot, 0.0);
    sum += share * vec3f(light.xy, smoothstep(-0.5, 0.5, (altitude - light.z) / max(light.w, 1.0)));
    rest -= share;
  }
  return sum + (1.0 - params.strength + rest);
}

// x: share of the sun that passes the terrain, y: share of the sky it leaves
// open, at `p` metres from the planet's centre.
fn relief_light(map: texture_2d_array<f32>, samp: sampler, params: relief_Params, p: vec3f) -> vec2f {
  return relief_sample(map, samp, params, p, 0.0).xy;
}

// Share of the sun that passes the terrain in the air at `p`, `altitude` metres up.
fn relief_air(map: texture_2d_array<f32>, samp: sampler, params: relief_Params, p: vec3f, altitude: f32) -> f32 {
  return relief_sample(map, samp, params, p, altitude).z;
}

// Share of a lightning strike's light that passes the terrain at `p`: all of it past the finest windows.
fn relief_strike(map: texture_2d_array<f32>, samp: sampler, params: relief_Params, p: vec3f) -> f32 {
  var sum = 0.0;
  var rest = params.strength;
  for (var k = 0; k < ${STRIKES} && rest > 0.0; k++) {
    let w = params.windows[k];
    let z = dot(p, w.centre);
    if (w.spacing <= 0.0 || z <= 0.0) { continue; }
    let uv = vec2f(dot(p, w.axisU), dot(p, w.axisV)) * (body_RADIUS / (z * w.spacing * ${SIDE}.0));
    let share = rest * saturate((0.49 - max(abs(uv.x), abs(uv.y))) * 16.0);
    if (share <= 0.0) { continue; }
    sum += share * textureSampleLevel(map, samp, uv + 0.5, ${SLOTS} + k, 0.0).x;
    rest -= share;
  }
  return sum + (1.0 - params.strength + rest);
}
