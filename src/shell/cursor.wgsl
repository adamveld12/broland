@group(0) @binding(0) var scene: texture_depth_2d;
@group(0) @binding(1) var<uniform> pixel: vec2u;
@group(0) @binding(2) var<storage, read_write> depth: f32;

@compute @workgroup_size(1)
fn main() {
  depth = textureLoad(scene, pixel, 0);
}
