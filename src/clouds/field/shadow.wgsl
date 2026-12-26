// The shadow map is an atlas of two local maps, MAP x MAP texels each: a fine one
// around the camera, and below it a wide one reaching towards the sun. They hold
// the cloud's optical depth toward the sun, indexed by where the ray toward the
// sun leaves the cloud base: r through all cloud under 2500 m and above, g from
// 2500 m, b from 4500 m; r is looked up as of 1300 m. A depth is stored as
// 1 / (1 + cloud_STORED depth), which keeps both thin and thick cloud apart in
// 8 bits. The rows below hold the cloud fraction of the whole planet on a
// longitude/latitude grid.
const cloud_STORED = 0.25;
// The local maps fade out between these cosines of the sun at the cloud base.
const cloud_LOW_SUN = vec2f(0.004, 0.015);
// A flat layer of optical depth d lets 1 / (1 + cloud_DIFFUSE d) of the light
// on it through, scattered or not, and sends the rest back (Bouthors, Neyret
// and Lefebvre 2006).
const cloud_DIFFUSE = 0.085;

struct cloud_Map {
  toMap: mat3x3f,     // camera offset to the map's axes (x, y across; z up)
  origin: vec3f,      // camera relative to the map's centre on the cloud base
  extent: f32,        // metres across, 0 while there is no map
  sun: vec3f,         // toward the sun, map axes
}

struct cloud_Shadow {
  local: cloud_Map,
  wide: cloud_Map,
  toWind: mat3x3f,    // surface axes to wind coordinates
  camQ: vec3f,        // camera in wind coordinates
  base: f32,          // radius of the cloud base
  sunQ: vec3f,        // toward the sun, wind coordinates
  present: f32,       // 0 on a planet without clouds
}

fn cloud_share(depth: f32) -> f32 {
  return 1.0 / (1.0 + cloud_DIFFUSE * depth);
}

fn cloud_depth(stored: f32) -> f32 {
  return (1.0 / max(stored, 1.0 / 255.0) - 1.0) / cloud_STORED;
}

// Follows the sun ray through a point to the cloud base, backwards from above
// it. xy: atlas coordinates there, z: how far the local map holds there, 0 to 1,
// w: the sun's cosine at the base. `height` is above the base, `row` the map's
// place in the atlas.
fn cloud_hit(size: vec2f, map: cloud_Map, row: f32, base: f32, offset: vec3f, height: f32) -> vec4f {
  if (map.extent == 0.0) { return vec4f(0.0); }
  let p = map.origin + map.toMap * offset;
  let sun = map.sun;
  let b = dot(p + vec3f(0.0, 0.0, base), sun);
  if (b <= cloud_LOW_SUN.x * base) { return vec4f(0.0); }
  let c = height * (2.0 * base + height);
  let along = -c / (b + sqrt(max(b * b - c, 0.0)));
  let hit = p + sun * along;
  let uv = hit.xy / map.extent + 0.5;
  let edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0;
  let weight = (1.0 - smoothstep(0.75, 0.97, edge)) * smoothstep(cloud_LOW_SUN.x, cloud_LOW_SUN.y, b / base);
  let half = 0.5 / size.x;
  let inside = clamp(uv, vec2f(half), vec2f(1.0 - half));
  return vec4f((inside + vec2f(0.0, row)) * vec2f(1.0, size.x / size.y), weight, b / base);
}

// x: optical depth of all cloud on the sun ray through a point, y: how far that
// holds, 0 outside the local maps.
fn cloud_column(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> vec2f {
  let size = vec2f(textureDimensions(map));
  let height = altitude - 1300.0;
  let near = cloud_hit(size, params.local, 0.0, params.base, offset, height);
  // Depth times weight, and the weight.
  var sum = vec2f(0.0);
  if (near.z < 1.0) {
    let wide = cloud_hit(size, params.wide, 1.0, params.base, offset, height);
    if (wide.z > 0.0) { sum = vec2f(cloud_depth(textureSampleLevel(map, samp, wide.xy, 0.0).r), 1.0) * wide.z; }
  }
  if (near.z > 0.0) { sum = mix(sum, vec2f(cloud_depth(textureSampleLevel(map, samp, near.xy, 0.0).r), 1.0), near.z); }
  return vec2f(sum.x / max(sum.y, 1e-6), sum.y);
}

// Fraction of sunlight that comes straight through the clouds to a point.
fn cloud_shadow(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> f32 {
  return cloud_light(map, samp, params, offset, altitude).x;
}

// cloud_light as a local map has it at `hit`, from cloud_hit.
fn cloud_mapped(map: texture_2d<f32>, samp: sampler, hit: vec4f, altitude: f32) -> vec2f {
  let t = textureSampleLevel(map, samp, hit.xy, 0.0).rgb;
  var stored: f32;
  if (altitude < 2500.0) {
    stored = mix(t.r, t.g, clamp((altitude - 1300.0) / 1200.0, 0.0, 1.0));
  } else if (altitude < 4500.0) {
    stored = mix(t.g, t.b, (altitude - 2500.0) / 2000.0);
  } else {
    stored = mix(t.b, 1.0, (altitude - 4500.0) / 4300.0);
  }
  let depth = cloud_depth(stored);
  // Scattered light takes the layer's vertical depth, not the slant one.
  return vec2f(exp(-depth), cloud_share(depth * clamp(hit.w, 0.2, 1.0)));
}

// x: as cloud_shadow. y: share of the light falling on the clouds above a point
// that gets through them, straight or scattered; never less than x.
fn cloud_light(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> vec2f {
  if (altitude >= 8800.0 || params.present == 0.0) { return vec2f(1.0); }
  let size = vec2f(textureDimensions(map));
  // Everything below is relative to the cloud base.
  let height = altitude - 1300.0;

  let q = normalize(params.camQ + params.toWind * offset);
  let place = vec2f(atan2(q.y, q.x + 1e-9) / 6.2831853 + 0.5, asin(clamp(q.z, -1.0, 1.0)) / 3.1415927 + 0.5);
  let rows = size.y - 2.0 * size.x;
  let at = vec2f(clamp(place.x, 0.5 / size.x, 1.0 - 0.5 / size.x), (2.0 * size.x + clamp(place.y * rows, 0.5, rows - 0.5)) / size.y);
  let fraction = textureSampleLevel(map, samp, at, 0.0).r;
  let mu = dot(q, params.sunQ);
  // Slanted rays meet more cloud.
  let slant = clamp(1.0 / max(mu, 0.05), 1.0, 3.0);
  // A cloudy part of the planet passes about 0.45 of the light, straight or not.
  var far = vec2f(1.0 - 0.85 * (1.0 - pow(max(1.0 - fraction, 1e-4), slant)), 1.0 - 0.55 * fraction);
  far = mix(far, vec2f(1.0), smoothstep(0.0, 4000.0, height));

  // The planet's fraction gives way to the wide map, and that to the fine one.
  let near = cloud_hit(size, params.local, 0.0, params.base, offset, height);
  var light = far;
  if (near.z < 1.0) {
    let wide = cloud_hit(size, params.wide, 1.0, params.base, offset, height);
    if (wide.z > 0.0) { light = mix(light, cloud_mapped(map, samp, wide, altitude), wide.z); }
  }
  if (near.z > 0.0) { light = mix(light, cloud_mapped(map, samp, near, altitude), near.z); }
  return light;
}
