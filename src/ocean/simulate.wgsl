// Animation of the four grids, ported from init.glsl of Bruneton, Neyret and
// Holzschuch 2010 (see LICENSE), with compute FFTs instead of butterfly passes.
// The Ocean class substitutes the ${...} constants. Each texel of a layer holds
// two complex values; after the transforms, the layers are:
//   0: heights of grids 1 to 4
//   1, 2: x and y slopes of grids 1, 2 and of grids 3, 4
//   3, 4: x and y horizontal displacements, in the same order

struct Params {
  e1: vec4f,
  e2: vec4f,
  // xy: pattern coordinate, z: grid side, w: share of slope variance
  grid: array<vec4f, 4>,
  // x: height bound, y: seconds since the last simulation
  more: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> amplitudes: array<array<vec4f, 2>>;
// Phase of each grid's frequency, in turns. Accumulated, so that it stays exact however long the run.
@group(0) @binding(2) var<storage, read_write> phases: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> fields: array<vec4f>;
@group(0) @binding(4) var wavesOut: texture_storage_2d_array<rgba16float, write>;

const N = ${N}u;
const TAU = 6.283185307;

fn getSpectrum(turns: f32, s0: vec2f, s0c: vec2f) -> vec2f {
  let c = cos(TAU * turns);
  let s = sin(TAU * turns);
  return vec2f((s0.x + s0c.x) * c - (s0.y + s0c.y) * s, (s0.x - s0c.x) * s + (s0.y - s0c.y) * c);
}

// i times z
fn i(z: vec2f) -> vec2f {
  return vec2f(-z.y, z.x);
}

@compute @workgroup_size(8, 8)
fn spectrum(@builtin(global_invocation_id) id: vec3u) {
  let texel = id.y * N + id.x;
  let mirror = ((N - id.y) % N) * N + (N - id.x) % N;
  let n = vec2f(select(vec2i(id.xy), vec2i(id.xy) - i32(N), id.xy >= vec2u(N / 2u)));
  let s = amplitudes[texel];
  let sc = amplitudes[mirror];

  var turns = phases[texel];
  var h: array<vec2f, 4>;
  var slope: array<vec2f, 4>;
  var chop: array<vec2f, 4>;
  for (var g = 0u; g < 4u; g++) {
    let k = n * (TAU / params.grid[g].z);
    let len = length(k);
    let w = sqrt(9.81 * len * (1.0 + len * len / (370.0 * 370.0)));
    turns[g] = fract(turns[g] + w * params.more.y / TAU);
    let s0 = select(s[g / 2u].xy, s[g / 2u].zw, g % 2u == 1u);
    let s0c = select(sc[g / 2u].xy, sc[g / 2u].zw, g % 2u == 1u);
    h[g] = getSpectrum(turns[g], s0, s0c);
    slope[g] = i(k.x * h[g]) - k.y * h[g];
    chop[g] = slope[g] * select(1.0 / len, 0.0, len == 0.0);
  }
  phases[texel] = turns;

  fields[texel] = vec4f(h[0] + i(h[1]), h[2] + i(h[3]));
  fields[N * N + texel] = vec4f(slope[0], slope[1]);
  fields[2u * N * N + texel] = vec4f(slope[2], slope[3]);
  fields[3u * N * N + texel] = vec4f(chop[0], chop[1]);
  fields[4u * N * N + texel] = vec4f(chop[2], chop[3]);
}

var<workgroup> line: array<vec4f, ${N2}>;

fn cmul(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

// Unnormalised inverse Stockham FFT of the line loaded into the first half of
// `line`. Returns where the result starts.
fn transform(local: u32) -> u32 {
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
      let turned = vec4f(cmul(b.xy, t), cmul(b.zw, t));
      let o = next + 2u * j - k;
      line[o] = a + turned;
      line[o + p] = a - turned;
    }
    source = next;
  }
  workgroupBarrier();
  return source;
}

@compute @workgroup_size(64)
fn rows(@builtin(local_invocation_index) local: u32, @builtin(workgroup_id) group: vec3u) {
  let base = (group.y * N + group.x) * N;
  for (var x = local; x < N; x += 64u) {
    line[x] = fields[base + x];
  }
  let result = transform(local);
  for (var x = local; x < N; x += 64u) {
    fields[base + x] = line[result + x];
  }
}

@compute @workgroup_size(64)
fn columns(@builtin(local_invocation_index) local: u32, @builtin(workgroup_id) group: vec3u) {
  let base = group.y * N * N + group.x;
  for (var y = local; y < N; y += 64u) {
    line[y] = fields[base + y * N];
  }
  let result = transform(local);
  for (var y = local; y < N; y += 64u) {
    textureStore(wavesOut, vec2u(group.x, y), group.y, line[result + y]);
  }
}
