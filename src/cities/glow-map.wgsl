// Makes the map of glow.wgsl: a soft spot for each city, then its coarser levels.
// Put bodyWgsl, frame.wgsl, glow.wgsl and `struct City` of afar.wgsl in front.
@group(0) @binding(0) var<storage, read> cities: array<City>;
@group(0) @binding(1) var<uniform> glow: city_Glow;
@group(0) @binding(2) var<storage, read> land: array<u32>;

struct Spot {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) light: f32,
}

@vertex
fn spot_vs(@builtin(vertex_index) i: u32, @builtin(instance_index) index: u32) -> Spot {
  let city = cities[index];
  let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let z = dot(city.dir, glow.up);
  if (z < 0.3) { return Spot(vec4f(0.0, 0.0, 0.0, 1.0), vec2f(0.0), 0.0); }
  // Streets and lamps thin out in the suburbs, and villages have few: as in afar.wgsl.
  let peak = clamp(0.25 + 0.75 * (city.radius - 350.0) / 650.0, 0.25, 1.0);
  var share = 1.0;
  if (city.land > 0u) {
    let side = city.land & 31u;
    let words = side * side / 32u;
    var fit = 0u;
    for (var w = 0u; w < words; w++) { fit += countOneBits(land[(city.land >> 5u) + w]); }
    share = min(1.0, 1.27 * f32(fit) / f32(32u * words));
  }
  let flux = peak * share * (city.radius * city.radius + 0.12 * max(city.size * city.size - city.radius * city.radius, 0.0));
  // As a bell curve of the same light, no narrower than the map can hold.
  let width = max(0.75 * city.radius, 0.7 * glow.texel);
  let at = vec2f(dot(city.dir, glow.x), dot(city.dir, glow.y)) / z + corner * (3.0 * width / body_RADIUS);
  return Spot(vec4f(at / glow.extent, 0.0, 1.0), corner * 3.0, flux / (2.0 * width * width));
}

@fragment
fn spot_fs(in: Spot) -> @location(0) vec4f {
  return vec4f(in.light * exp(-0.5 * dot(in.at, in.at)), 0.0, 0.0, 0.0);
}
