// Meshes of plain colours, lit by the engine's sun and sky. The engine's
// frame.wgsl and lighting WGSL are prepended.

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
  let v = -normalize(in.offset);
  // Sails and other sheets are seen from both sides: turn the normal to the side that faces the camera.
  var face = normalize(cross(dpdx(in.offset), dpdy(in.offset)));
  if (dot(face, v) < 0.0) { face = -face; }
  // Geometry without normals is flat.
  var n = face;
  if (dot(in.normal, in.normal) > 1e-6) {
    n = normalize(in.normal);
    if (dot(n, face) < 0.0) { n = -n; }
  }

  let roughness = in.material.x;
  let metallic = in.material.y;
  let light = sky_lightAt(in.offset);
  let mirrored = sky_mirrored(reflect(-v, n), light, in.offset, roughness * roughness);
  let colour = shade_surface(in.colour * (1.0 - metallic), roughness, n, in.offset) + in.colour * metallic * mirrored;
  // A lamp looks as bright by day as by night: divide out the exposure.
  return vec4f(colour + node.glow.rgb / sky_u.exposure, 1.0);
}
