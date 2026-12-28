// The engine's sun and sky on a surface of a plain colour, for the fragment
// shaders of a game's meshes. The engine's frame.wgsl and lighting WGSL are
// prepended. `offset` is from the camera; a zero normal means flat faces.
fn painted(offset: vec3f, normal: vec3f, colour: vec3f, material: vec2f, glow: vec3f) -> vec4f {
  let v = -normalize(offset);
  // Sails and other sheets are seen from both sides: turn the normal to the side that faces the camera.
  var face = normalize(cross(dpdx(offset), dpdy(offset)));
  if (dot(face, v) < 0.0) { face = -face; }
  // Geometry without normals is flat.
  var n = face;
  if (dot(normal, normal) > 1e-6) {
    n = normalize(normal);
    if (dot(n, face) < 0.0) { n = -n; }
  }

  let roughness = material.x;
  let metallic = material.y;
  let light = sky_lightAt(offset);
  let mirrored = sky_mirrored(reflect(-v, n), light, offset, roughness * roughness);
  let lit = shade_surface(colour * (1.0 - metallic), roughness, n, offset) + colour * metallic * mirrored;
  // A lamp looks as bright by day as by night: divide out the exposure.
  return vec4f(lit + glow / sky_u.exposure, 1.0);
}
