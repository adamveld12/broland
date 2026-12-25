// The Ocean class substitutes the ${...} constants. Each texel carries four complex values, so
// eight real fields: (Dx + i Dz), (h + i dDx/dz), (sx + i sz), (dDx/dx + i dDz/dz).

struct Params {
  e1: vec4f,
  e2: vec4f,
  cascade: array<vec4f, 4>,
  more: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> amplitudes: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> fields: array<array<vec4f, 2>>;
@group(0) @binding(3) var<storage, read_write> foam: array<f32>;
@group(0) @binding(4) var displacementOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(5) var slopesOut: texture_storage_2d_array<rgba16float, write>;

const N = ${N}u;
const TAU = 6.283185307;
const CHOPPINESS = 0.9;
// Angular frequencies are multiples of this, so the motion repeats and time can be wrapped.
const OMEGA_STEP = TAU / ${PERIOD}.0;

fn cmul(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

@compute @workgroup_size(8, 8)
fn spectrum(@builtin(global_invocation_id) id: vec3u) {
  let i = (id.z * N + id.y) * N + id.x;
  let n = vec2f(select(vec2i(id.xy), vec2i(id.xy) - i32(N), id.xy >= vec2u(N / 2u)));
  let k = n * (TAU / params.cascade[id.z].z);
  let len = length(k);
  let unit = k / max(len, 1e-9);
  // Deep-water dispersion.
  let omega = round(sqrt(9.81 * len) / OMEGA_STEP) * OMEGA_STEP;
  let turn = vec2f(cos(omega * params.e2.w), sin(omega * params.e2.w));
  let a = amplitudes[i];
  let h = cmul(a.xy, vec2f(turn.x, -turn.y)) + cmul(a.zw, turn);
  let ih = vec2f(-h.y, h.x);

  let dx = CHOPPINESS * unit.x * ih;
  let dz = CHOPPINESS * unit.y * ih;
  let sx = k.x * ih;
  let sz = k.y * ih;
  let jxx = -CHOPPINESS * k.x * unit.x * h;
  let jzz = -CHOPPINESS * k.y * unit.y * h;
  let jxz = -CHOPPINESS * k.x * unit.y * h;
  fields[i] = array(
    vec4f(dx + vec2f(-dz.y, dz.x), h + vec2f(-jxz.y, jxz.x)),
    vec4f(sx + vec2f(-sz.y, sz.x), jxx + vec2f(-jzz.y, jzz.x)),
  );
}

override columns: bool = false;

var<workgroup> line: array<array<vec4f, 2>, ${N2}>;

fn rotate(v: vec4f, t: vec2f) -> vec4f {
  return vec4f(cmul(v.xy, t), cmul(v.zw, t));
}

// Inverse Stockham FFT of one row or column, held in workgroup memory.
@compute @workgroup_size(64)
fn fft(@builtin(local_invocation_index) local: u32, @builtin(workgroup_id) group: vec3u) {
  let stride = select(1u, N, columns);
  let base = group.y * N * N + group.x * select(N, 1u, columns);
  for (var i = local; i < N; i += 64u) {
    line[i] = fields[base + i * stride];
  }
  var source = 0u;
  for (var p = 1u; p < N; p *= 2u) {
    workgroupBarrier();
    let next = N - source;
    for (var j = local; j < N / 2u; j += 64u) {
      let k = j & (p - 1u);
      let angle = 0.5 * TAU * f32(k) / f32(p);
      let t = vec2f(cos(angle), sin(angle));
      let a = line[source + j];
      let b = line[source + j + N / 2u];
      let b0 = rotate(b[0], t);
      let b1 = rotate(b[1], t);
      let o = next + 2u * j - k;
      line[o] = array(a[0] + b0, a[1] + b1);
      line[o + p] = array(a[0] - b0, a[1] - b1);
    }
    source = next;
  }
  workgroupBarrier();
  for (var i = local; i < N; i += 64u) {
    fields[base + i * stride] = line[source + i];
  }
}

// Whitecaps break where the surface pinches far beyond its usual amount, on the crest.
fn breaking(p: vec2u) -> f32 {
  let f = fields[N * N + (p.y % N) * N + p.x % N];
  let jacobian = (1.0 + f[1].z) * (1.0 + f[1].w) - f[0].w * f[0].w;
  let spread = CHOPPINESS * sqrt(params.cascade[1].w);
  return smoothstep(2.6, 3.5, (1.0 - jacobian) / spread) * smoothstep(0.0, 0.15, f[0].z);
}

@compute @workgroup_size(8, 8)
fn assemble(@builtin(global_invocation_id) id: vec3u) {
  let i = (id.z * N + id.y) * N + id.x;
  let f = fields[i];
  let displacement = vec3f(f[0].x, f[0].z, f[0].y);
  let jxz = f[0].w;
  let slope = f[1].xy;
  let jacobian = (1.0 + f[1].z) * (1.0 + f[1].w) - jxz * jxz;
  var cover = 0.0;
  if (id.z == 1u) {
    // A breaker is long across the wind: join it with its crosswind neighbours, (-2, 3) texels away.
    let side = max(breaking(id.xy + vec2u(N - 2u, 3u)), breaking(id.xy + vec2u(2u, N - 3u)));
    let near = max(breaking(id.xy + vec2u(N - 1u, 1u)), breaking(id.xy + vec2u(1u, N - 1u)));
    let fresh = max(breaking(id.xy), max(0.8 * near, 0.5 * side));
    let texel = id.y * N + id.x;
    foam[texel] = max(foam[texel] * params.more.z, fresh);
    // Brightest where it breaks now; what is left behind is thin.
    cover = max(fresh, 0.35 * foam[texel]);
  }
  textureStore(displacementOut, id.xy, id.z, vec4f(displacement, jacobian));
  textureStore(slopesOut, id.xy, id.z, vec4f(slope, dot(slope, slope), cover));
}
