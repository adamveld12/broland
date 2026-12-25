// The painted cloud patterns that do not depend on time, baked once into two cube
// maps. map.wgsl moves them with the winds. Follows noise.wgsl.
// a: cloud systems, cirrus, cell pattern, streets. b: fair-weather fields, type, towers.

@group(0) @binding(0) var out: texture_storage_2d_array<rgba8unorm, write>;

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

fn texel_dir(id: vec3u) -> vec3f {
  let uv = (vec2f(id.xy) + 0.5) / f32(textureDimensions(out).x);
  return face_dir(id.z, uv.x * 2.0 - 1.0, uv.y * 2.0 - 1.0);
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

// Curl-like distortion, coarse then fine.
fn distort(d: vec3f) -> vec3f {
  let p = normalize(d + 0.055 * cross(d, gradient(d * 2.7)));
  return normalize(p + 0.016 * cross(p, gradient(p * 8.0 + 31.0)));
}

// Signed noise is stored as 0.5 + 0.6 v.
fn pack(v: f32) -> f32 {
  return 0.5 + 0.6 * v;
}

@compute @workgroup_size(8, 8)
fn pattern_a(@builtin(global_invocation_id) id: vec3u) {
  let d = texel_dir(id);
  let p = distort(d);
  // Stretched along the parallels. A very broad term opens regions wide enough to show land and sea.
  let system = fbm(p * vec3f(4.2, 4.2, 7.0), 7) + 0.1 * fbm(p * 31.0 + 9.0, 3) + 0.3 * perlin(d * 2.3 + 57.0, 65536);
  let cirrus = fbm(p * vec3f(5.0, 5.0, 17.0) + 77.0, 5);
  let street = perlin(p * vec3f(22.0, 22.0, 120.0), 65536);
  textureStore(out, id.xy, id.z, vec4f(pack(system), pack(cirrus), worley(p * 62.0, 65536), pack(street)));
}

@compute @workgroup_size(8, 8)
fn pattern_b(@builtin(global_invocation_id) id: vec3u) {
  let d = texel_dir(id);
  let p = distort(d);
  textureStore(out, id.xy, id.z, vec4f(pack(fbm(p * 13.0 + 5.0, 3)), pack(fbm(d * 11.0 + 40.0, 3)), pack(fbm(d * 26.0 + 3.0, 3)), 1.0));
}
