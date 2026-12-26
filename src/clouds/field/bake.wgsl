// Fills the shadow atlas. Follows density.wgsl, whose parameters here are those of
// a viewer at the map's centre with no wind.

struct Bake {
  u: vec3f,
  extent: f32,
  v: vec3f,
  base: f32,
  c: vec3f,         // map centre, unit, wind coordinates
  sun: vec3f,       // wind coordinates
  row: u32,         // first row of this dispatch
}

@group(0) @binding(0) var<uniform> bake: Bake;
@group(0) @binding(1) var out: texture_storage_2d<rgba8unorm, write>;

// Optical depth along the sun ray between two heights above the base.
fn segment(start: vec3f, b: f32, low: f32, high: f32, steps: i32) -> f32 {
  let c0 = low * (2.0 * bake.base + low);
  let c1 = high * (2.0 * bake.base + high);
  // A low ray may never get down to `low`: it starts at its lowest point. The far
  // end covers the whole layer at the lowest sun.
  let s0 = max(c0 / (b + sqrt(max(b * b + c0, 0.0))), -b);
  let s1 = min(c1 / (b + sqrt(b * b + c1)), 300000.0);
  if (s1 <= s0) { return 0.0; }
  let ds = (s1 - s0) / f32(steps);
  var depth = 0.0;
  for (var i = 0; i < steps; i++) {
    let s = s0 + ds * (f32(i) + 0.5);
    let height = (s * s + 2.0 * b * s) / (sqrt(bake.base * bake.base + s * s + 2.0 * b * s) + bake.base);
    depth += cloud_density(start + bake.sun * s, height + cloud_FLOOR, max(ds * 0.5, 80.0)) * ds;
  }
  return depth;
}

@compute @workgroup_size(8, 8)
fn shadow(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(out).x;
  let texel = id.xy + vec2u(0u, bake.row);
  let h = ((vec2f(texel) + 0.5) / f32(size) - 0.5) * bake.extent;
  // Point on the base sphere relative to the map centre, without cancellation.
  let flat = bake.u * h.x + bake.v * h.y;
  let r = bake.base;
  let d2 = dot(h, h);
  let len = sqrt(r * r + d2);
  let start = flat * (r / len) - bake.c * (r * d2 / (len * (len + r)));
  let up = (bake.c * r + flat) / len;
  let b = r * max(dot(up, bake.sun), cloud_LOW_SUN.x);

  let top = segment(start, b, 3200.0, 7500.0, 6);
  let middle = segment(start, b, 1200.0, 3200.0, 8);
  // Clouds reach down to the lowest base, under the floor the map counts from.
  let low = segment(start, b, cloud_base(0.0) - cloud_FLOOR, 1200.0, 10);
  let t = 1.0 / (1.0 + cloud_STORED * vec3f(low + middle + top, middle + top, top));
  textureStore(out, texel, vec4f(t, 1.0));
}

@group(0) @binding(2) var weather: texture_cube<f32>;
@group(0) @binding(3) var weather_sampler: sampler;

// Cloud fraction of the whole planet, written below the local maps.
@compute @workgroup_size(8, 8)
fn planet(@builtin(global_invocation_id) id: vec3u) {
  let width = textureDimensions(out).x;
  let rows = textureDimensions(out).y - 2u * width;
  if (id.y >= rows) { return; }
  let lon = ((f32(id.x) + 0.5) / f32(width) - 0.5) * 6.2831853;
  let lat = ((f32(id.y) + 0.5) / f32(rows) - 0.5) * 3.1415927;
  let dir = vec3f(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
  let w = textureSampleLevel(weather, weather_sampler, dir, 1.0);
  textureStore(out, vec2u(id.x, 2u * width + id.y), vec4f(clamp(w.r * 1.1 + 0.1 * w.b, 0.0, 1.0), 0.0, 0.0, 1.0));
}
