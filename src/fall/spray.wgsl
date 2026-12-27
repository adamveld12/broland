// Spray that the wind tears off breaking crests, of src/fall/spray.ts. The frame,
// the lighting, the ocean and drops.wgsl are prepended.

struct spray_Params {
  lattice: vec3f, // the puffs' lattice from the camera, wrapped
  clock: f32,     // seconds, wrapped to 600
  up: vec3f,
  eye: f32,       // metres of the camera above the sea's level
  wind: vec3f,    // m/s
  strength: f32,  // 0 to 1
  depth: f32,     // metres of water
}
@group(1) @binding(0) var<uniform> spray_u: spray_Params;
@group(1) @binding(1) var spray_depth: texture_depth_2d;

// Seconds a puff lasts: a whole number of times in the clock's 600.
const spray_LIFE = 1.5;

struct spray_Varyings {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) offset: vec3f,
  @location(2) @interpolate(flat) alpha: f32,
  @location(3) @interpolate(flat) seed: vec2f,
}

@vertex
fn spray_puff(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> spray_Varyings {
  let none = spray_Varyings(vec4f(0.0, 0.0, -1.0, 1.0), vec2f(0.0), vec3f(0.0), 0.0, vec2f(0.0));
  let own = drops_random(instance);
  // Half fill a small box, so that there are enough close by.
  let near = (instance & 1u) == 0u;
  let box = select(160.0, 48.0, near);
  let at = (fract(own.xyz + spray_u.lattice / box + 0.5) - 0.5) * box;
  let flat = at - spray_u.up * dot(at, spray_u.up);
  let base = flat - spray_u.up * spray_u.eye;
  // Foam as fresh as this has broken within the last two seconds.
  let foam = textureSampleLevel(ocean_waves, ocean_repeat, ocean_uv(base, 1) - ocean_params.drift.xy, 5, 0.0).a;
  if (foam < 0.55) { return none; }
  let moved = ocean_displace(base, spray_u.up, length(base), spray_u.depth);
  let crest = smoothstep(0.0, 0.25 * ocean_params.sea.y, dot(moved, spray_u.up));
  if (crest <= 0.0) { return none; }

  let turn = spray_u.clock / spray_LIFE + own.w;
  let age = fract(turn);
  let time = age * spray_LIFE;
  let r = drops_random(instance + 7919u * (1u + u32(turn) % 400u));
  // Thrown up a little, caught by the wind, and falling slowly as the drops are fine.
  let p = base + moved + spray_u.wind * (0.35 + 0.5 * r.x) * time
    + spray_u.up * (0.1 + (0.8 + 3.0 * r.y) * spray_u.strength * time - 1.6 * time * time);
  let away = length(p);
  let size = mix(0.2, 0.7 + 0.9 * r.z, sqrt(age)) * select(1.7, 1.0, near);
  // Facing the camera, and longer along the wind as far as that is seen from the side.
  let look = p / max(away, 1e-3);
  let along = spray_u.wind - look * dot(spray_u.wind, look);
  let sideways = length(along) / max(length(spray_u.wind), 1e-3);
  let x = along / max(length(along), 1e-3);
  let y = cross(look, x);
  let uv = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let corner = p + uv.x * size * (1.0 + 1.6 * sideways) * x + uv.y * size * y;
  // Gone before the box's edge, where it wraps, and in the camera's face.
  let seen = (1.0 - smoothstep(0.36 * box, 0.48 * box, length(flat))) * smoothstep(1.0, 4.0, away);
  let left = (1.0 - age) * sqrt(1.0 - age) * smoothstep(0.0, 0.08, age);
  let alpha = 0.4 * spray_u.strength * crest * smoothstep(0.55, 0.85, foam) * left * seen;
  return spray_Varyings(frame.viewProj * vec4f(corner, 1.0), uv, corner, alpha, r.zw * 64.0);
}

@fragment
fn spray_colour(in: spray_Varyings) -> @location(0) vec4f {
  // Reverse depth: nearer is greater.
  let depth = textureLoad(spray_depth, vec2u(in.position.xy), 0);
  if (in.position.z <= depth) { discard; }
  let round = max(1.0 - dot(in.uv, in.uv), 0.0);
  // Torn into threads along the wind.
  let q = in.uv * vec2f(2.0, 5.0) + in.seed;
  let torn = 0.6 * ocean_noise(q, vec2i(4096)) + 0.4 * ocean_noise(q * 3.0, vec2i(4096));
  var alpha = in.alpha * round * smoothstep(0.25, 0.75, torn);
  if (alpha < 0.002) { discard; }
  if (depth > 0.0) {
    // Fades into the water that it touches, with no edge there.
    let clip = in.position.xy / vec2f(textureDimensions(spray_depth)) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
    let behind = frame.invViewProj * vec4f(clip, depth, 1.0);
    alpha *= saturate((length(behind.xyz / behind.w) - length(in.offset)) / 0.6);
  }
  return vec4f(drops_light(in.offset, true) * alpha, alpha);
}
