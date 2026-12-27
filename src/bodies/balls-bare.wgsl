// One face of the cube map of a world without a sea or life, from the functions its land
// is made of. Appended to bareCode(); `bare.center` is the face's middle.
// balls.ts puts `balls_S`, `balls_T` and `balls_SIDE` before it.

struct balls_Face {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) face: u32,
}

@vertex
fn balls_faceVertex(@builtin(vertex_index) i: u32, @builtin(instance_index) face: u32) -> balls_Face {
  return balls_Face(vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0), face);
}

// Without air r: reflectance; g: height, m. With it rgb: reflectance; a: height.
@fragment
fn balls_bare(in: balls_Face) -> @location(0) vec4f {
  let at = in.position.xy / balls_SIDE * 2.0 - 1.0;
  let dir = normalize(bare.center + at.x * balls_S[in.face] + at.y * balls_T[in.face]);
  let ground = bare_ground(dir - bare.center, vec2f(2.0 * body_RADIUS / balls_SIDE));
  if (balls_AIRLESS) { return vec4f(ground.colour.g, ground.height.x, 0.0, 1.0); }
  return vec4f(ground.colour, ground.height.x);
}
