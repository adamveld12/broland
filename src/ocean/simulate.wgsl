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
  // x: height bound, y: seconds since the last simulation, z: gain of the wind sea's long waves
  more: vec4f,
  // x: share of the way to the new amplitudes
  sea: vec4f,
  // x: wind speed, y: inverse wave age, zw: direction in the pattern
  wind: vec4f,
  // x: peak wavenumber, y: height variance, zw: direction in the pattern
  swell: array<vec4f, ${TRAINS}>,
}

@group(0) @binding(0) var<uniform> params: Params;
// Per texel, the unit phasor of each grid's h0(k).
@group(0) @binding(1) var<storage, read> phasors: array<array<vec4f, 2>>;
// Per texel, |h0(k)| of the four grids: of the sea wanted, and of the sea shown.
@group(0) @binding(5) var<storage, read_write> wanted: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> shown: array<vec4f>;
// Phase of each grid's frequency, in turns. Accumulated, so that it stays exact however long the run.
@group(0) @binding(2) var<storage, read_write> phases: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> fields: array<vec4f>;
@group(0) @binding(4) var wavesOut: texture_storage_2d_array<rgba16float, write>;

const N = ${N}u;
const TAU = 6.283185307;
const K_MIN = vec4f(${K_MIN});

// The spectrum of spectrum.ts with a direction, and a narrow peak for each swell train; m^4.
fn density(k: vec2f) -> f32 {
  let len = length(k);
  let u = params.wind.x;
  let age = params.wind.y;
  let c = sqrt(body_GRAVITY * len * (1.0 + len * len / (370.0 * 370.0))) / len;
  let kp = body_GRAVITY * (age / u) * (age / u);
  let cp = sqrt(body_GRAVITY * kp * (1.0 + kp * kp / (370.0 * 370.0))) / kp;
  let z0 = (3.7e-5 * u * u / body_GRAVITY) * pow(u / cp, 0.9);
  let ustar = 0.41 * u / log(10.0 / z0);
  let lpm = exp(-1.25 * (kp / len) * (kp / len));
  let gamma = 1.7 + 6.0 * max(log(age), 0.0);
  let sigma = 0.08 * (1.0 + 4.0 / (age * age * age));
  let off = sqrt(len / kp) - 1.0;
  let fp = lpm * pow(gamma, exp(-off * off / (2.0 * sigma * sigma))) * exp(-age / sqrt(10.0) * off);
  let bl = params.more.z * 0.5 * 0.006 * sqrt(age) * cp / c * fp;
  let alpham = 0.01 * (1.0 + select(3.0, 1.0, ustar < 0.23) * log(ustar / 0.23));
  let bh = 0.5 * max(alpham, 0.0) * 0.23 / c * exp(-0.25 * (len / 370.0 - 1.0) * (len / 370.0 - 1.0)) * lpm;
  let x = min(10.0, log(2.0) / 4.0 + 4.0 * pow(c / cp, 2.5) + 0.13 * ustar / 0.23 * pow(0.23 / c, 2.5));
  // cos 2φ about the wind, and a soft edge to the half plane downwind, so that a turning sea does not pop.
  let along = dot(k, params.wind.zw) / len;
  // 1 + tanh(x) cos 2φ as a sum of non-negative terms: across the wind it is near 0, where Metal's
  // fast maths can round the direct form below 0, and the square root of that is NaN.
  let loose = 2.0 / (1.0 + exp(2.0 * x)); // 1 - tanh(x)
  let spread = (loose + 2.0 * (1.0 - loose) * along * along) * smoothstep(-0.2, 0.2, along) / (0.5 * TAU);
  var sum = (bl + bh) * spread / (len * len * len * len);
  for (var i = 0; i < ${TRAINS}; i++) {
    let train = params.swell[i];
    if (train.y <= 0.0) { continue; }
    let lengths = log(len / train.x) / 0.12;
    let angle = atan2(k.x * train.w - k.y * train.z, dot(k, train.zw)) / 0.14;
    let square = lengths * lengths + angle * angle;
    if (square < 30.0) {
      sum += train.y * exp(-0.5 * square) / (TAU * 0.12 * 0.14 * len * len);
    }
  }
  return sum;
}

@compute @workgroup_size(8, 8)
fn shape(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(select(vec2i(id.xy), vec2i(id.xy) - i32(N), id.xy >= vec2u(N / 2u)));
  var h = vec4f(0.0);
  for (var g = 0u; g < 4u; g++) {
    let dk = TAU / params.grid[g].z;
    let k = n * dk;
    if (all(abs(k) < vec2f(K_MIN[g]))) { continue; }
    h[g] = sqrt(0.5 * density(k)) * dk;
  }
  wanted[id.y * N + id.x] = h;
}

@compute @workgroup_size(8, 8)
fn ease(@builtin(global_invocation_id) id: vec3u) {
  let texel = id.y * N + id.x;
  // After a jump nothing of the old sea is kept, not even a NaN.
  if (params.sea.x >= 1.0) {
    shown[texel] = wanted[texel];
  } else {
    shown[texel] = mix(shown[texel], wanted[texel], params.sea.x);
  }
}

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
  let s = phasors[texel];
  let sc = phasors[mirror];
  let size = shown[texel];
  let sizec = shown[mirror];

  var turns = phases[texel];
  var h: array<vec2f, 4>;
  var slope: array<vec2f, 4>;
  var chop: array<vec2f, 4>;
  for (var g = 0u; g < 4u; g++) {
    let k = n * (TAU / params.grid[g].z);
    let len = length(k);
    let w = sqrt(body_GRAVITY * len * (1.0 + len * len / (370.0 * 370.0)));
    // Backwards, as the transform's waves are exp(i(kx + phase)): so they travel along k, downwind.
    turns[g] = fract(turns[g] - w * params.more.y / TAU);
    let s0 = size[g] * select(s[g / 2u].xy, s[g / 2u].zw, g % 2u == 1u);
    let s0c = sizec[g] * select(sc[g / 2u].xy, sc[g / 2u].zw, g % 2u == 1u);
    h[g] = getSpectrum(turns[g], s0, s0c);
    slope[g] = i(k.x * h[g]) - k.y * h[g];
    chop[g] = slope[g] * select(${CHOP} / len, 0.0, len == 0.0);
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
