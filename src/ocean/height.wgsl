// Appended to surface.wgsl, so the height read back is the one the vertices get.

// xyz: camera vertical, w: water depth under the camera
@group(0) @binding(0) var<uniform> ocean_below: vec4f;
@group(0) @binding(1) var<storage, read_write> ocean_height: f32;

@compute @workgroup_size(1)
fn ocean_probe() {
  let vertical = ocean_below.xyz;
  // Waves move water sideways: find the point of the flat sea that ends up under the camera.
  var source = vec3f(0.0);
  var moved = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    moved = ocean_displace(source, vertical, 0.0, ocean_below.w);
    source = vertical * dot(moved, vertical) - moved;
  }
  ocean_height = dot(moved, vertical);
}
