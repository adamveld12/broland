// Halves a face of a ball's map.
@group(0) @binding(0) var balls_from: texture_2d<f32>;

@vertex
fn balls_mipVertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn balls_mip(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2u(position.xy) * 2u;
  let last = textureDimensions(balls_from) - 1u;
  var sum = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) { sum += textureLoad(balls_from, min(at + vec2u(i & 1u, i >> 1u), last), 0); }
  return sum * 0.25;
}
