// One-time generation of the tiling noise volumes and the weather map.

fn hash3(p: vec3i) -> vec3u {
  var v = bitcast<vec3u>(p) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

fn rand3(p: vec3i) -> vec3f {
  return vec3f(hash3(p) >> vec3u(8u)) / 16777216.0;
}

fn wrap(p: vec3i, period: i32) -> vec3i {
  return ((p % period) + period) % period;
}

// Gradient noise repeating every `period` lattice cells, roughly in [-1, 1].
fn perlin(p: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var corners: array<f32, 8>;
  for (var c = 0; c < 8; c++) {
    let o = vec3i(c & 1, (c >> 1) & 1, c >> 2);
    corners[c] = dot(rand3(wrap(i + o, period)) * 2.0 - 1.0, f - vec3f(o));
  }
  let x = mix(vec4f(corners[0], corners[2], corners[4], corners[6]), vec4f(corners[1], corners[3], corners[5], corners[7]), u.x);
  let y = mix(x.xz, x.yw, u.y);
  return mix(y.x, y.y, u.z) * 1.6;
}

// 1 at a cell's feature point, falling to 0 with distance.
fn worley(p: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  var best = 1.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let o = vec3i(x, y, z);
        let d = vec3f(o) + rand3(wrap(i + o, period)) - f;
        best = min(best, dot(d, d));
      }
    }
  }
  return 1.0 - sqrt(best);
}

fn billows(p: vec3f, frequency: i32) -> f32 {
  let k = f32(frequency);
  return 0.625 * worley(p * k, frequency) + 0.25 * worley(p * k * 2.0, frequency * 2) + 0.125 * worley(p * k * 4.0, frequency * 4);
}

// --- Noise volumes: r8 texels packed four to a word, rows padded to 256 bytes. ---

struct Volume { size: u32, detail: u32 }
@group(0) @binding(0) var<uniform> volume: Volume;
@group(0) @binding(1) var<storage, read_write> texels: array<u32>;
@group(0) @binding(2) var<storage, read> finer: array<u32>;

fn row_words(size: u32) -> u32 {
  return max((size / 4u + 63u) / 64u, 1u) * 64u;
}

fn value_at(p: vec3f) -> f32 {
  if (volume.detail == 1u) {
    return clamp(billows(p, 3) * 1.3 - 0.15, 0.0, 1.0);
  }
  let shape = 0.5 + 0.5 * (perlin(p * 4.0, 4) + 0.5 * perlin(p * 8.0, 8) + 0.25 * perlin(p * 16.0, 16));
  let cells = billows(p, 4);
  // Perlin-Worley: connected like Perlin, with Worley's round edges.
  let value = cells + clamp(shape, 0.0, 1.0) * (1.0 - cells);
  return clamp((value - 0.35) * 1.7, 0.0, 1.0);
}

@compute @workgroup_size(4, 4, 4)
fn fill(@builtin(global_invocation_id) id: vec3u) {
  let size = volume.size;
  if (id.x * 4u >= size || id.y >= size || id.z >= size) { return; }
  var word = 0u;
  for (var i = 0u; i < 4u; i++) {
    let p = (vec3f(f32(id.x * 4u + i), f32(id.y), f32(id.z)) + 0.5) / f32(size);
    word |= u32(value_at(p) * 255.0 + 0.5) << (8u * i);
  }
  texels[(id.z * size + id.y) * row_words(size) + id.x] = word;
}

// `volume.size` is the coarser level's size; widths below 4 still fill one word.
@compute @workgroup_size(4, 4, 4)
fn shrink(@builtin(global_invocation_id) id: vec3u) {
  let size = volume.size;
  if (id.x * 4u >= size || id.y >= size || id.z >= size) { return; }
  let fine = size * 2u;
  var word = 0u;
  for (var i = 0u; i < min(size, 4u); i++) {
    let base = vec3u(id.x * 4u + i, id.y, id.z) * 2u;
    var sum = 0u;
    for (var c = 0u; c < 8u; c++) {
      let p = base + vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
      sum += (finer[(p.z * fine + p.y) * row_words(fine) + p.x / 4u] >> (8u * (p.x % 4u))) & 255u;
    }
    word |= ((sum + 4u) / 8u) << (8u * i);
  }
  texels[(id.z * size + id.y) * row_words(size) + id.x] = word;
}

// --- Weather map ---

// Surface moisture from the climate model, 6 faces of MOIST x MOIST.
@group(0) @binding(3) var<storage, read> moisture: array<f32>;
@group(0) @binding(4) var weather_out: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(5) var weather_in: texture_2d_array<f32>;

const MOIST = 64;
// The player's start, 34.87 S 166.02 W, is given fair weather.
const START = vec3f(-0.79614, -0.19813, -0.57172);

// Direction of a cube-map texel, in WebGPU's face order. u, v in [-1, 1].
fn face_dir(face: u32, u: f32, v: f32) -> vec3f {
  var d: vec3f;
  switch face {
    case 0u: { d = vec3f(1.0, -v, -u); }
    case 1u: { d = vec3f(-1.0, -v, u); }
    case 2u: { d = vec3f(u, 1.0, v); }
    case 3u: { d = vec3f(u, -1.0, -v); }
    case 4u: { d = vec3f(u, -v, 1.0); }
    default: { d = vec3f(-u, -v, -1.0); }
  }
  return normalize(d);
}

fn moisture_at(face: u32, uv: vec2f) -> f32 {
  let p = clamp(uv * f32(MOIST) - 0.5, vec2f(0.0), vec2f(f32(MOIST) - 1.001));
  let i = vec2i(p);
  let f = fract(p);
  let at = i32(face) * MOIST * MOIST + i.y * MOIST + i.x;
  return mix(
    mix(moisture[at], moisture[at + 1], f.x),
    mix(moisture[at + MOIST], moisture[at + MOIST + 1], f.x),
    f.y);
}

fn fbm(p: vec3f, octaves: i32) -> f32 {
  var sum = 0.0;
  var gain = 0.5;
  var q = p;
  for (var i = 0; i < octaves; i++) {
    sum += gain * perlin(q, 65536);
    q = q * 2.13 + vec3f(19.1, 7.7, 13.3);
    gain *= 0.56;
  }
  return sum;
}

fn gradient(p: vec3f) -> vec3f {
  let e = 0.05;
  let v = perlin(p, 65536);
  return (vec3f(perlin(p + vec3f(e, 0.0, 0.0), 65536), perlin(p + vec3f(0.0, e, 0.0), 65536), perlin(p + vec3f(0.0, 0.0, e), 65536)) - v) / e;
}

// Rodrigues rotation of p about the unit axis.
fn turn(p: vec3f, axis: vec3f, angle: f32) -> vec3f {
  let c = cos(angle);
  return p * c + cross(axis, p) * sin(angle) + axis * dot(axis, p) * (1.0 - c);
}

fn band(lat: f32, centre: f32, width: f32) -> f32 {
  let x = (lat - centre) / width;
  return exp(-min(x * x, 30.0));
}

@compute @workgroup_size(8, 8)
fn weather(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(weather_out).x;
  let uv = (vec2f(id.xy) + 0.5) / f32(size);
  let d = face_dir(id.z, uv.x * 2.0 - 1.0, uv.y * 2.0 - 1.0);
  let lat = degrees(asin(clamp(d.z, -1.0, 1.0)));
  let tropics = band(lat, 5.0, 9.0);
  let storms = band(abs(lat), 50.0, 14.0);

  // Curl-like distortion, coarse then fine.
  var p = normalize(d + 0.055 * cross(d, gradient(d * 2.7)));
  p = normalize(p + 0.016 * cross(p, gradient(p * 8.0 + 31.0)));

  // Mid-latitude cyclones: the pattern is twisted around each centre and gets spiral arms.
  var arms = 0.0;
  for (var i = 0; i < 18; i++) {
    let r = rand3(vec3i(i, 91, 7));
    let south = select(1.0, -1.0, i % 2 == 1);
    let latitude = radians(south * (38.0 + 24.0 * r.x));
    let longitude = 6.2831853 * (f32(i / 2) + 0.8 * r.y) / 9.0 + select(0.0, 0.35, i % 2 == 1);
    let centre = vec3f(cos(latitude) * cos(longitude), cos(latitude) * sin(longitude), sin(latitude));
    let radius = 0.1 + 0.13 * r.z;
    let away = distance(p, centre) / radius;
    if (away < 2.6) {
      let fall = exp(-away * away * 0.7);
      let east = normalize(cross(vec3f(0.0, 0.0, 1.0), centre));
      let north = cross(centre, east);
      let angle = atan2(dot(d, north), dot(d, east) + 1e-6);
      // South of the equator a low turns clockwise.
      let spiral = cos(2.0 * angle - south * 6.0 * sqrt(away + 0.05) + 6.28 * r.y);
      arms += fall * (0.75 * spiral + 0.12);
      p = turn(p, centre, south * 2.1 * fall);
    }
  }

  let moist = moisture_at(id.z, uv);
  // Wanted cloudiness by latitude.
  var want = 0.27 + 0.3 * tropics - 0.2 * band(abs(lat), 23.0, 10.0) + 0.24 * storms + 0.06 * band(abs(lat), 85.0, 18.0);
  want += 0.45 * (moist - 0.5);

  // Stretched along the parallels. A very broad term opens regions wide enough to show land and sea.
  let system = fbm(p * vec3f(4.2, 4.2, 7.0), 7) + 0.42 * arms + 0.1 * fbm(p * 31.0 + 9.0, 3)
    + 0.3 * perlin(d * 2.3 + 57.0, 65536);
  let level = system + 0.62 * (want - 0.5);
  let core = smoothstep(-0.02, 0.22, level);
  // Broken fair-weather fields around and between the systems, drawn up into streets.
  let street = smoothstep(-0.15, 0.3, perlin(p * vec3f(22.0, 22.0, 120.0), 65536));
  let field = smoothstep(-0.05, 0.25, fbm(p * 13.0 + 5.0, 3) + 0.35 * (want - 0.45));
  // Sheets away from the tropics break into cells about 100 km across.
  let cells = smoothstep(0.02, 0.4, worley(p * 62.0, 65536));
  let cellular = (1.0 - tropics) * (1.0 - smoothstep(0.6, 0.95, core));
  var coverage = max(core * 0.95 * mix(1.0, 0.25 + 0.9 * cells, cellular), field * street * 0.5 * smoothstep(-0.25, 0.0, level));

  // 0 stratocumulus sheet, 0.45 cumulus, 1 tower.
  var kind = 0.45 - 0.35 * smoothstep(0.3, 0.8, core) * (1.0 - tropics) + 0.25 * fbm(d * 11.0 + 40.0, 3);
  let towers = smoothstep(0.55, 0.95, core) * smoothstep(0.0, 0.35, fbm(d * 26.0 + 3.0, 3)) * (tropics + 0.45 * storms);
  kind = mix(kind, 1.0, clamp(towers * 1.5, 0.0, 1.0));

  var cirrus = smoothstep(0.05, 0.45, fbm(p * vec3f(5.0, 5.0, 17.0) + 77.0, 5) + 0.15 * (tropics + storms) - 0.05);

  // Fair-weather cumulus at the start, with a ragged border.
  let near = 1.0 - smoothstep(0.015, 0.05, distance(d, START) + 0.02 * fbm(d * 40.0, 3));
  coverage = mix(coverage, clamp(0.09 + 0.2 * fbm(d * 180.0, 3), 0.04, 0.18), near);
  kind = mix(kind, 0.22, near);
  cirrus *= 1.0 - 0.8 * near;

  coverage *= smoothstep(0.02, 0.12, coverage);
  textureStore(weather_out, id.xy, id.z, vec4f(coverage, clamp(kind, 0.0, 1.0), cirrus, coverage));
}

// Averages coverage, type and cirrus; alpha keeps the maximum coverage, for cloud_bound.
@compute @workgroup_size(8, 8)
fn weather_mip(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(weather_out).x;
  if (id.x >= size || id.y >= size) { return; }
  let base = vec2i(id.xy) * 2;
  let last = vec2i(textureDimensions(weather_in)) - 1;
  var sum = vec3f(0.0);
  var peak = 0.0;
  // One ring of neighbours is included in the maximum, so that bilinear lookups stay covered.
  for (var y = -1; y < 3; y++) {
    for (var x = -1; x < 3; x++) {
      let t = textureLoad(weather_in, clamp(base + vec2i(x, y), vec2i(0), last), id.z, 0);
      peak = max(peak, t.a);
      if (x >= 0 && x < 2 && y >= 0 && y < 2) { sum += t.rgb; }
    }
  }
  textureStore(weather_out, id.xy, id.z, vec4f(sum * 0.25, peak));
}
