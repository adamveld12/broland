@group(0) @binding(0) var displacementIn: texture_2d_array<f32>;
@group(0) @binding(1) var slopesIn: texture_2d_array<f32>;
@group(0) @binding(2) var displacementOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(3) var slopesOut: texture_storage_2d_array<rgba16float, write>;

fn mean(source: texture_2d_array<f32>, p: vec2u, layer: u32) -> vec4f {
  return 0.25 * (textureLoad(source, p, layer, 0) + textureLoad(source, p + vec2u(1, 0), layer, 0)
    + textureLoad(source, p + vec2u(0, 1), layer, 0) + textureLoad(source, p + vec2u(1, 1), layer, 0));
}

@compute @workgroup_size(8, 8)
fn down(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(displacementOut))) { return; }
  textureStore(displacementOut, id.xy, id.z, mean(displacementIn, id.xy * 2u, id.z));
  textureStore(slopesOut, id.xy, id.z, mean(slopesIn, id.xy * 2u, id.z));
}
