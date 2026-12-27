// Comes before every shader made with PostPasses.module.
struct post_Uniforms {
  exposure: f32,
  // Share of the image that is bloom.
  bloom: f32,
  bloomLevels: f32,
  // How far the eye has gone over to night vision, 0 to 1.
  night: f32,
}

@group(0) @binding(0) var<uniform> post_u: post_Uniforms;
@group(0) @binding(1) var post_sampler: sampler;
@group(0) @binding(2) var post_source: texture_2d<f32>;

struct post_Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex
fn post_fullscreen(@builtin(vertex_index) i: u32) -> post_Vertex {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return post_Vertex(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}

fn post_tap(uv: vec2f) -> vec3f {
  return textureSampleLevel(post_source, post_sampler, uv, 0.0).rgb;
}
