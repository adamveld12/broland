// Drops, flakes and splashes of src/fall/index.ts. Frame and the lighting are
// prepended.

struct fall_Params {
  // Where each kind's lattice is from the camera, metres, wrapped.
  offsets: array<vec4f, 8>,
  // How far each kind moves past the camera while the shutter is open.
  streaks: array<vec4f, 8>,
  ground: vec3f,  // the splashes' lattice from the camera
  clock: f32,     // seconds, wrapped to 600
  up: vec3f,
  eye: f32,       // metres above the ground or water
  pixel: f32,     // radians
  snow: f32,      // share of what falls
  size: f32,
  cover: f32,     // 1 while fall_cover is drawn
  // Camera-relative axes to fall_cover, whose z points at where the rain comes from.
  coverProj: mat4x4f,
}
@group(1) @binding(0) var<uniform> fall_u: fall_Params;
@group(1) @binding(1) var fall_depth: texture_depth_2d;
// The trees around as the rain sees them.
@group(1) @binding(2) var fall_cover: texture_depth_2d;

struct fall_Varyings {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) offset: vec3f,
  @location(2) alpha: f32,
  @location(3) @interpolate(flat) snow: u32,
  @location(4) @interpolate(flat) base: vec3f,
}

fn fall_random(n: u32) -> vec4f {
  var v = n * vec4u(1664525u, 2654435761u, 3266489917u, 668265263u) + vec4u(1013904223u, 374761393u, 1274126177u, 2246822519u);
  v = (v ^ (v >> vec4u(15u))) * 0x2c1b3c6du;
  v = (v ^ (v >> vec4u(13u))) * 0x297a2d39u;
  return vec4f(v >> vec4u(16u)) / 65535.0;
}

// Whether a crown keeps off what falls to camera + p. `luck`, 0 to 1, lets some
// drip through.
fn fall_sheltered(p: vec3f, luck: f32) -> bool {
  if (fall_u.cover == 0.0 || luck < 0.08) { return false; }
  let clip = (fall_u.coverProj * vec4f(p, 1.0)).xyz;
  if (any(abs(clip.xy) >= vec2f(1.0))) { return false; }
  let at = (clip.xy * vec2f(0.5, -0.5) + 0.5) * vec2f(textureDimensions(fall_cover));
  return textureLoad(fall_cover, vec2u(at), 0) > clip.z + 0.001;
}

// What a drop or a flake at camera + offset sends to the camera.
fn fall_light(offset: vec3f, snow: bool) -> vec3f {
  let light = sky_lightAt(offset);
  let c = dot(normalize(offset), sky_u.sunDir);
  if (snow) {
    return 1.3 * (light.diffuse + 0.5 * light.sun + sky_u.night) / sky_PI;
  }
  // A drop passes on a wide view of the sky, and much of the sun behind it.
  let forward = 0.36 / (4.0 * sky_PI * pow(1.64 - 1.6 * c, 1.5));
  return 1.3 * (light.diffuse + sky_u.night) / sky_PI + light.sun * forward * 0.4;
}

@vertex
fn fall_drop(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> fall_Varyings {
  let r = fall_random(instance);
  let snow = r.w < fall_u.snow;
  let kind = (instance & 3u) + select(0u, 4u, snow);
  // Half fill a small box, so that there are enough close by.
  let box = select(36.0, 12.0, (instance & 4u) != 0u);
  var at = (fract(r.xyz + fall_u.offsets[kind].xyz / box + 0.5) - 0.5) * box;
  if (snow) {
    // Whole turns in the clock's 600 s.
    let turns = floor(vec3f(90.0, 130.0, 170.0) + 60.0 * r.zxy);
    at += 0.25 * sin(turns * (fall_u.clock * 6.2831853 / 600.0) + r.yzx * 6.2831853);
  }
  if (fall_sheltered(at, fract(r.w * 97.0))) {
    return fall_Varyings(vec4f(0.0, 0.0, -1.0, 1.0), vec2f(0.0), at, 0.0, 0u, at);
  }
  let away = length(at);
  let streak = fall_u.streaks[kind].xyz;
  let moved = length(streak);
  let width = select(0.004, 0.035, snow) * fall_u.size * (0.7 + 0.6 * fract(r.w * 17.0));
  // At least about a pixel across, and as much fainter.
  let wide = max(width, 1.2 * away * fall_u.pixel);
  let span = min(moved, 2.5) + wide;
  let axis = streak / max(moved, 1e-6);
  let across = cross(axis, at);
  let side = across / max(length(across), 1e-6);
  let uv = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let p = at + 0.5 * (uv.x * wide * side + uv.y * span * axis);
  // Gone before the box's faces, where they wrap.
  let fade = (1.0 - smoothstep(0.34 * box, 0.47 * box, away)) * smoothstep(0.4, 1.5, away);
  // A flake blown far while the shutter is open leaves a faint smear.
  let smear = select(1.0, clamp(4.0 * wide / span, 0.3, 1.0), snow);
  let alpha = select(0.4, 0.85, snow) * smear * fade * width / wide * min(1.0, 1.2 / max(moved, 1e-6));
  return fall_Varyings(frame.viewProj * vec4f(p, 1.0), uv, at, alpha, u32(snow), at);
}

// Reverse depth: nearer is greater.
fn fall_hidden(position: vec4f) -> bool {
  return position.z <= textureLoad(fall_depth, vec2u(position.xy), 0);
}

@fragment
fn fall_dropColour(in: fall_Varyings) -> @location(0) vec4f {
  if (fall_hidden(in.position)) { discard; }
  let alpha = in.alpha * (1.0 - in.uv.x * in.uv.x) * (1.0 - in.uv.y * in.uv.y);
  return vec4f(fall_light(in.offset, in.snow == 1u) * alpha, alpha);
}

// The scene's surface seen in the direction of camera + p; zero for sky.
fn fall_surface(p: vec3f) -> vec3f {
  let clip = frame.viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.0) { return vec3f(0.0); }
  let ndc = clip.xy / clip.w;
  if (any(abs(ndc) >= vec2f(1.0))) { return vec3f(0.0); }
  let size = vec2f(textureDimensions(fall_depth));
  let depth = textureLoad(fall_depth, vec2u((ndc * vec2f(0.5, -0.5) + 0.5) * size), 0);
  if (depth <= 0.0) { return vec3f(0.0); }
  let q = frame.invViewProj * vec4f(ndc, depth, 1.0);
  return q.xyz / q.w;
}

@vertex
fn fall_splash(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> fall_Varyings {
  // Four a second, each at a new place.
  let own = fall_random(instance).x;
  let turn = fall_u.clock * 4.0 + own;
  let age = fract(turn);
  let r = fall_random(instance + 7919u * (1u + u32(turn) % 2400u));
  let at = (fract(r.xyz + fall_u.ground / 18.0 + 0.5) - 0.5) * 18.0;
  let up = fall_u.up;
  let flat = at - up * dot(at, up);
  let p = flat - up * fall_u.eye;
  let away = length(p);
  let right = normalize(cross(p, up));
  let uv = vec2f(f32(vertex & 1u) * 2.0 - 1.0, f32(vertex >> 1u));
  let size = 0.02 + 0.05 * age;
  let lift = max(size, away * fall_u.pixel * 2.0);
  var alpha = 0.5 * (1.0 - age) * (1.0 - smoothstep(6.0, 9.0, length(flat))) * (1.0 - fall_u.snow);
  if (fall_sheltered(p, r.w)) { alpha = 0.0; }
  let corner = p * 0.995 + uv.x * lift * right + uv.y * 0.7 * lift * up;
  return fall_Varyings(frame.viewProj * vec4f(corner, 1.0), uv, p, alpha, 0u, p);
}

// A small crown of spray. It is drawn over whatever ground is seen where it
// would be on level ground, as long as that is near the same height: reading the
// depth per vertex would make the vertices wait for the whole scene.
@fragment
fn fall_splashColour(in: fall_Varyings) -> @location(0) vec4f {
  let found = fall_surface(in.base);
  if (all(found == vec3f(0.0)) || abs(dot(found - in.base, fall_u.up)) > 0.5) { discard; }
  let d = length(in.uv);
  // Broken into droplets.
  let alpha = in.alpha * smoothstep(0.35, 0.7, d) * (1.0 - smoothstep(0.75, 1.0, d)) * (0.55 + 0.45 * cos(in.uv.x * 11.0));
  return vec4f(fall_light(in.offset, false) * alpha, alpha);
}
