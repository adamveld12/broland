@group(0) @binding(0) var<storage, read_write> sink: u32;

@compute @workgroup_size(1)
fn main() {
  sink = 1u;
}
