// The smooth wind over the whole sea as a small cube of values, so that each
// pixel need not loop over the weather's systems. Follows wind.wgsl; the Ocean
// class substitutes ${MAP}. Read by ocean_windAt in surface.wgsl, whose face
// layout this is: texels on the edges, so that faces meet without a seam.

@group(0) @binding(0) var<uniform> wind_params: wind_Params;
@group(0) @binding(1) var<storage, read_write> map: array<vec4f>;

const MAP = ${MAP}u;

@compute @workgroup_size(8, 8)
fn bake(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(MAP))) { return; }
  let axis = id.z / 2u;
  let uv = vec2f(id.xy) / f32(MAP - 1u) * 2.0 - 1.0;
  var d = vec3f(0.0);
  d[axis] = select(1.0, -1.0, id.z % 2u == 1u);
  d[(axis + 1u) % 3u] = uv.x;
  d[(axis + 2u) % 3u] = uv.y;
  map[(id.z * MAP + id.y) * MAP + id.x] = vec4f(wind_mean(normalize(d), 10.0), 0.0);
}
