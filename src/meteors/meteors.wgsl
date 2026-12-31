// Meteors: a streak each, drawn over the finished sky. Part of the atmosphere
// module, so that the ground, the clouds and the air hide them as they do the stars.

struct meteors_Streak {
  // Metres from the camera to its two ends; how bright it is, and how much of that is the train it leaves.
  tail: vec3f,
  light: f32,
  head: vec3f,
  train: f32,
}
@group(3) @binding(0) var<uniform> meteors_streaks: array<meteors_Streak, ${MOST}>;

struct meteors_Vertex {
  @builtin(position) position: vec4f,
  // From tail to head, 0 to 1, and pixels to the side.
  @location(0) @interpolate(linear) at: vec2f,
  @location(1) @interpolate(flat) index: u32,
}

// Half the width of the quad, px.
const meteors_SIDE = 5.0;

@vertex
fn meteors_vs(@builtin(vertex_index) i: u32, @builtin(instance_index) index: u32) -> meteors_Vertex {
  let streak = meteors_streaks[index];
  let a = frame.viewProj * vec4f(streak.tail, 1.0);
  let b = frame.viewProj * vec4f(streak.head, 1.0);
  // One that passes the camera's side is left out.
  if (a.w <= 0.0 || b.w <= 0.0) { return meteors_Vertex(vec4f(0.0, 0.0, 0.0, 1.0), vec2f(0.0), index); }
  let pa = a.xy / a.w * frame.viewport * 0.5;
  let pb = b.xy / b.w * frame.viewport * 0.5;
  var along = pb - pa;
  let long = length(along);
  along = select(vec2f(1.0, 0.0), along / max(long, 1e-3), long > 1e-3);
  let end = f32(i >> 1u);
  let side = (f32(i & 1u) * 2.0 - 1.0) * meteors_SIDE;
  let p = mix(pa, pb, end) + along * (end * 2.0 - 1.0) * meteors_SIDE + vec2f(-along.y, along.x) * side;
  let past = meteors_SIDE / max(long, 1.0);
  return meteors_Vertex(vec4f(p / (0.5 * frame.viewport), 0.0, 1.0), vec2f(mix(-past, 1.0 + past, end), side), index);
}

@fragment
fn meteors_fs(in: meteors_Vertex) -> @location(0) vec4f {
  let streak = meteors_streaks[in.index];
  let uv = in.position.xy / frame.viewport;
  let far = length(streak.head);
  let dir = normalize(sky_unproject(uv, 1.0));
  var open = 1.0;
  let depth = textureLoad(sky_depth, vec2u(uv * vec2f(textureDimensions(sky_depth))), 0);
  if (depth > 0.0 && length(sky_unproject(uv, depth)) < far) { open = 1.0 - textureSampleLevel(sky_scene, sky_sampler, uv, 0.0).a; }
  let h = max(frame.camAltitude * 0.001, 0.0005);
  if (h < 20.0) {
    if (sky_CLOUDS) { open *= sky_cloudAt(in.position.xy, sky_FAR).a; }
  }
  let air = textureSampleLevel(sky_transmittance, sky_sampler, sky_transmittanceUv(min(h, sky_u.height), dot(frame.camUp, dir)), 0.0).rgb;
  let x = saturate(in.at.x);
  let past = max(max(-in.at.x, in.at.x - 1.0), 0.0);
  let beside = exp(-in.at.y * in.at.y / 1.6) * exp(-past * past * 4000.0);
  // The body itself glows white and the hot air behind it green from oxygen, which outlasts it.
  let body = pow(x, 6.0) * (1.0 - streak.train) * vec3f(1.0, 0.97, 0.88);
  let wake = 0.35 * x * smoothstep(0.0, 0.25, 1.0 - x + 0.25) * vec3f(0.35, 1.0, 0.55);
  // As with the stars, exposure is partly undone.
  let light = streak.light * pow(max(sky_u.exposure, 0.3), -0.7);
  return vec4f((body + wake) * (light * beside * open) * select(air, vec3f(1.0), h > 60.0), 0.0);
}
