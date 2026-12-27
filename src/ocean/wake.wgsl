// Draws what hulls and splashes do to water into a window of it seen from above, which
// surface.wgsl and rivers.wgsl read: r height (m), g and b its slopes to the window's east and north, a foam.
// Heights and slopes add up, so that wakes interfere where they cross; foam takes the most.
// Appended to waves-made.wgsl.

struct Trail {
  @builtin(position) position: vec4f,
  // x: metres behind the hull's middle along its track, y: to starboard of it,
  // z: -1 and 1 at the ribbon's edges, w: speed there
  @location(0) track: vec4f,
  // x: seconds since the hull was there, yz: the hull's motion there, in the window, w: hull's length
  @location(1) past: vec4f,
  // x: beam, yz: strengths of waves and foam
  @location(2) hull: vec3f,
}

@vertex
fn trail_vs(@location(0) at: vec2f, @location(1) track: vec4f, @location(2) past: vec4f, @location(3) hull: vec3f) -> Trail {
  return Trail(vec4f(at, 0.0, 1.0), track, past, hull);
}

@fragment
fn trail_fs(in: Trail) -> @location(0) vec4f {
  let edge = 1.0 - smoothstep(0.75, 1.0, abs(in.track.z));
  let made = made_trail(in.track.x, in.track.y, in.track.w, in.past.x, in.past.w, in.hull.x, in.hull.yz) * edge;
  // Behind the hull is the window's direction against `past.yz`, starboard is it turned clockwise.
  let forward = normalize(in.past.yz);
  let starboard = vec2f(forward.y, -forward.x);
  return vec4f(made.x, starboard * made.z - forward * made.y, made.w);
}

struct Near {
  @builtin(position) position: vec4f,
  // xy: metres forward and to starboard of the hull's middle
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) forward: vec2f,
  // x: length, y: beam, z: speed, w: stir
  @location(2) @interpolate(flat) hull: vec4f,
  // x: phase of the rings, y: half the window's side, zw: strengths of waves and foam
  @location(3) @interpolate(flat) more: vec4f,
}

// One quad around a hull. `centre`: in the window; `forward`: its bow there.
@vertex
fn hull_vs(
  @builtin(vertex_index) vertex: u32,
  @location(0) centre: vec2f, @location(1) forward: vec2f, @location(2) hull: vec4f, @location(3) more: vec4f,
) -> Near {
  let corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let local = corner * (vec2f(0.5 * hull.x, 0.5 * hull.y) + 14.0);
  let starboard = vec2f(forward.y, -forward.x);
  let at = centre + forward * local.x + starboard * local.y;
  return Near(vec4f(at / more.y, 0.0, 1.0), local, forward, hull, more);
}

@fragment
fn hull_fs(in: Near) -> @location(0) vec4f {
  let made = made_near(in.local, in.hull.z, in.hull.w, in.more.x, in.hull.x, in.hull.y, in.more.zw);
  let starboard = vec2f(in.forward.y, -in.forward.x);
  return vec4f(made.x, made.y * in.forward + made.z * starboard, made.w);
}

struct Splash {
  @builtin(position) position: vec4f,
  // Metres from its middle, east and north.
  @location(0) local: vec2f,
  // x: seconds since, y: radius, z: height, w: half the quad's side
  @location(1) @interpolate(flat) splash: vec4f,
}

// `centre`: in the window; `half`: the window's half side.
@vertex
fn splash_vs(
  @builtin(vertex_index) vertex: u32,
  @location(0) centre: vec2f, @location(1) splash: vec4f, @location(2) half: f32,
) -> Splash {
  let local = (vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0) * splash.w;
  return Splash(vec4f((centre + local) / half, 0.0, 1.0), local, splash);
}

@fragment
fn splash_fs(in: Splash) -> @location(0) vec4f {
  let r = length(in.local);
  let made = made_splash(r, in.splash.x, in.splash.y, in.splash.z) * (1.0 - smoothstep(0.75, 1.0, r / in.splash.w));
  return vec4f(made.x, made.y * in.local / max(r, 1e-3), made.z);
}
