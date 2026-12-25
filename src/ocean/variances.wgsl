// Filtered slope variances along and across the wind, ported from variances.glsl
// of Bruneton, Neyret and Holzschuch 2010 (see LICENSE). The Ocean class
// substitutes the ${...} constants.

struct Filter {
  grids: vec4f,
  slopeVarianceDelta: f32,
}

@group(0) @binding(0) var<uniform> filtering: Filter;
@group(0) @binding(1) var<storage, read> amplitudes: array<array<vec4f, 2>>;
@group(0) @binding(2) var table: texture_storage_3d<rgba16float, write>;

const N = ${N}u;
const SIZE = ${SIZE}.0;
const TAU = 6.283185307;

fn slopeVariances(k: vec2f, a: f32, b: f32, c: f32, sample: vec2f) -> vec2f {
  let w = 1.0 - exp(a * k.x * k.x + b * k.x * k.y + c * k.y * k.y);
  let kw = k * w;
  return kw * kw * dot(sample, sample) * 2.0;
}

@compute @workgroup_size(1)
fn variances(@builtin(global_invocation_id) id: vec3u) {
  let cell = vec3f(id);
  var a = pow(cell.x / (SIZE - 1.0), 4.0) * 10.0;
  var c = pow(cell.z / (SIZE - 1.0), 4.0) * 10.0;
  let b = -(2.0 * cell.y / (SIZE - 1.0) - 1.0) * sqrt(a * c);
  a = -0.5 * a;
  c = -0.5 * c;

  var sum = vec2f(filtering.slopeVarianceDelta);
  for (var y = 0u; y < N; y++) {
    // Summed per row, so that small terms are not lost against the total.
    var row = vec2f(0.0);
    for (var x = 0u; x < N; x++) {
      let n = vec2i(i32(x), i32(y));
      let k = TAU * vec2f(select(n, n - i32(N), n >= vec2i(i32(N / 2u))));
      let s = amplitudes[y * N + x];
      row += slopeVariances(k / filtering.grids.x, a, b, c, s[0].xy);
      row += slopeVariances(k / filtering.grids.y, a, b, c, s[0].zw);
      row += slopeVariances(k / filtering.grids.z, a, b, c, s[1].xy);
      row += slopeVariances(k / filtering.grids.w, a, b, c, s[1].zw);
    }
    sum += row;
  }
  textureStore(table, id, vec4f(sum, 0.0, 0.0));
}
