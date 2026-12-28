// Meshes of plain colours, lit by the engine's sun and sky. The engine's
// frame.wgsl and lighting WGSL and paint.wgsl are prepended.

@group(1) @binding(0) var<uniform> model: mat4x4f; // model to camera-relative surface axes
struct Node {
  place: mat4x4f, // within the model
  glow: vec4f, // light it gives off itself, on the screen's scale
}

@group(1) @binding(1) var<uniform> node: Node;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f, // from the camera, m
  @location(1) normal: vec3f,
  @location(2) colour: vec3f,
  @location(3) material: vec2f, // roughness, metallic
}

@vertex
fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) colour: vec3f, @location(3) material: vec2f) -> Varyings {
  let world = model * node.place;
  let offset = (world * vec4f(position, 1.0)).xyz;
  // A node that shears or stretches needs the inverse transpose for its normals:
  // these cross products are that, times the determinant.
  let at = node.place;
  let turned = mat3x3f(cross(at[1].xyz, at[2].xyz), cross(at[2].xyz, at[0].xyz), cross(at[0].xyz, at[1].xyz)) * normal;
  return Varyings(frame.viewProj * vec4f(offset, 1.0), offset, (model * vec4f(turned, 0.0)).xyz, colour, material);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  return painted(in.offset, in.normal, in.colour, in.material, node.glow.rgb);
}
