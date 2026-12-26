// A rotor turning too fast to see its blades: a thin disc with a trace of them.
// The engine's frame.wgsl and lighting WGSL are prepended.

struct Spin {
  model: mat4x4f, // model to camera-relative surface axes
  node: mat4x4f, // the rotor within the model, turned as it is now
  centre: vec4f, // of the disc within the node; its radius
  across: vec4f, // the disc's first axis; number of blades
  up: vec4f, // its second axis; how far the disc has taken over from the blades
  colour: vec4f, // of the blades; angle of one of them
  tip: vec4f, // colour of the blades' ends
}

@group(1) @binding(0) var<uniform> spin: Spin;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f, // from the camera, m
  @location(1) at: vec2f, // on the disc, 1 at the rim
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> Varyings {
  let at = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let local = spin.centre.xyz + (spin.across.xyz * at.x + spin.up.xyz * at.y) * spin.centre.w;
  let offset = (spin.model * spin.node * vec4f(local, 1.0)).xyz;
  return Varyings(frame.viewProj * vec4f(offset, 1.0), offset, at);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let r = length(in.at);
  let angle = atan2(in.at.y, in.at.x) - spin.colour.w;
  // Strongest where a blade is now, and trailing off to nothing between.
  let trace = pow(max(0.5 + 0.5 * cos(angle * spin.across.w), 0.0), 3.0);
  let hub = 1.0 - smoothstep(0.1, 0.13, r);
  let alpha = max((0.22 + 0.4 * trace) * (1.0 - smoothstep(0.94, 1.0, r)), hub) * spin.up.w;
  var normal = normalize((spin.model * spin.node * vec4f(cross(spin.across.xyz, spin.up.xyz), 0.0)).xyz);
  if (dot(normal, in.offset) > 0.0) { normal = -normal; }
  let colour = mix(spin.colour.rgb, spin.tip.rgb, smoothstep(0.86, 0.9, r));
  return vec4f(shade_surface(colour, 0.6, normal, in.offset), alpha);
}
