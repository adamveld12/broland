// Sampling side of the tree shadow maps. Sky declares the bindings in its group 2.

struct shadow_Params {
  // Camera-relative surface axes to each cascade's clip space.
  matrices: array<mat4x4f, 3>,
  // xyz: depth bias of each cascade; w: strength, 0 when no map is drawn.
  bias: vec4f,
  // The same for a lightning strike, in the layers after the sun's.
  strikes: array<mat4x4f, 2>,
  strikeBias: vec4f,
}

fn shadow_cascade(map: texture_depth_2d_array, samp: sampler_comparison, cascade: u32, clip: vec3f, bias: f32) -> f32 {
  let texel = 1.0 / vec2f(textureDimensions(map));
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  let depth = clip.z + bias;
  // Four bilinear comparisons: an edge about three texels wide.
  return 0.25 * (textureSampleCompareLevel(map, samp, uv + texel * vec2f(-0.75, -0.25), cascade, depth)
    + textureSampleCompareLevel(map, samp, uv + texel * vec2f(0.25, -0.75), cascade, depth)
    + textureSampleCompareLevel(map, samp, uv + texel * vec2f(0.75, 0.25), cascade, depth)
    + textureSampleCompareLevel(map, samp, uv + texel * vec2f(-0.25, 0.75), cascade, depth));
}

// Sunlight that still reaches the shade, through and between the leaves.
const shadow_THROUGH = 0.2;

// Share of sunlight that passes the trees at camera + offset (metres).
fn shadow_trees(map: texture_depth_2d_array, samp: sampler_comparison, params: shadow_Params, offset: vec3f) -> f32 {
  let strength = params.bias.w * (1.0 - smoothstep(2200.0, 3000.0, length(offset)));
  if (strength <= 0.0) { return 1.0; }
  var lit = 0.0;
  var rest = 1.0;
  for (var i = 0u; i < 3u && rest > 0.0; i++) {
    let clip = (params.matrices[i] * vec4f(offset, 1.0)).xyz;
    // Blends into the next cascade over the outer tenth.
    let share = rest * saturate((0.99 - max(abs(clip.x), abs(clip.y))) * 10.0);
    if (share > 0.0) {
      lit += share * shadow_cascade(map, samp, i, clip, params.bias[i]);
      rest -= share;
    }
  }
  return 1.0 - strength * (1.0 - shadow_THROUGH) * (1.0 - lit - rest);
}

// The same for the light of a lightning strike.
fn shadow_strike(map: texture_depth_2d_array, samp: sampler_comparison, params: shadow_Params, offset: vec3f) -> f32 {
  let strength = params.strikeBias.w * (1.0 - smoothstep(330.0, 440.0, length(offset)));
  if (strength <= 0.0) { return 1.0; }
  var lit = 0.0;
  var rest = 1.0;
  for (var i = 0u; i < 2u && rest > 0.0; i++) {
    let clip = (params.strikes[i] * vec4f(offset, 1.0)).xyz;
    let share = rest * saturate((0.99 - max(abs(clip.x), abs(clip.y))) * 10.0);
    if (share > 0.0) {
      lit += share * shadow_cascade(map, samp, 3u + i, clip, params.strikeBias[i]);
      rest -= share;
    }
  }
  return 1.0 - strength * (1.0 - shadow_THROUGH) * (1.0 - lit - rest);
}
