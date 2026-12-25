@group(0) @binding(0) var source: texture_2d_array<f32>;
@group(0) @binding(1) var target_: texture_storage_2d_array<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn down(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(target_))) { return; }
  let p = id.xy * 2u;
  let sum = textureLoad(source, p, id.z, 0) + textureLoad(source, p + vec2u(1, 0), id.z, 0)
    + textureLoad(source, p + vec2u(0, 1), id.z, 0) + textureLoad(source, p + vec2u(1, 1), id.z, 0);
  textureStore(target_, id.xy, id.z, 0.25 * sum);
}
