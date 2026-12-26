// Tiling noise shared by the cloud volumes and the weather patterns.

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
