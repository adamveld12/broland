// The shadow map is an atlas. The top MAP x MAP texels hold sunlight transmittance
// around the camera, indexed by where the ray toward the sun leaves the cloud base:
// r through all cloud under 2500 m and above, g from 2500 m, b from 4500 m; r is
// looked up as of 1300 m. The rows below hold the cloud
// fraction of the whole planet on a longitude/latitude grid.

struct cloud_Shadow {
  toMap: mat3x3f,     // camera offset to the map's axes (x, y across; z up)
  origin: vec3f,      // camera relative to the map's centre on the cloud base
  extent: f32,        // metres across the local map
  sun: vec3f,         // toward the sun, map axes
  base: f32,          // radius of the cloud base
  toWind: mat3x3f,    // surface axes to wind coordinates
  camQ: vec3f,        // camera in wind coordinates
  local: f32,         // 0 when there is no local map
  sunQ: vec3f,        // toward the sun, wind coordinates
  present: f32,       // 0 on a planet without clouds
}

fn cloud_shadow(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, offset: vec3f, altitude: f32) -> f32 {
  if (altitude >= 8800.0 || params.present == 0.0) { return 1.0; }
  let size = vec2f(textureDimensions(map));
  // Everything below is relative to the cloud base.
  let height = altitude - 1300.0;

  let q = normalize(params.camQ + params.toWind * offset);
  let place = vec2f(atan2(q.y, q.x + 1e-9) / 6.2831853 + 0.5, asin(clamp(q.z, -1.0, 1.0)) / 3.1415927 + 0.5);
  let rows = size.y - size.x;
  let at = vec2f(clamp(place.x, 0.5 / size.x, 1.0 - 0.5 / size.x), (size.x + clamp(place.y * rows, 0.5, rows - 0.5)) / size.y);
  let fraction = textureSampleLevel(map, samp, at, 0.0).r;
  let mu = dot(q, params.sunQ);
  // Slanted rays meet more cloud.
  let slant = clamp(1.0 / max(mu, 0.05), 1.0, 3.0);
  var far = 1.0 - 0.85 * (1.0 - pow(max(1.0 - fraction, 1e-4), slant));
  far = mix(far, 1.0, smoothstep(0.0, 4000.0, height));

  if (params.local == 0.0) { return far; }
  let p = params.origin + params.toMap * offset;
  let sun = params.sun;
  // Follow the sun ray to the cloud base; backwards for points above it.
  let b = dot(p + vec3f(0.0, 0.0, params.base), sun);
  if (b <= 0.02 * params.base) { return far; }
  let c = height * (2.0 * params.base + height);
  let along = -c / (b + sqrt(max(b * b - c, 0.0)));
  let hit = p + sun * along;
  let uv = hit.xy / params.extent + 0.5;
  let edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0;
  let weight = (1.0 - smoothstep(0.75, 0.97, edge)) * smoothstep(0.02, 0.08, b / params.base);
  if (weight <= 0.0) { return far; }

  let half = 0.5 / size.x;
  let t = textureSampleLevel(map, samp, clamp(uv, vec2f(half), vec2f(1.0 - half)) * vec2f(1.0, size.x / size.y), 0.0).rgb;
  var near: f32;
  if (altitude < 2500.0) {
    near = mix(t.r, t.g, clamp(height / 1200.0, 0.0, 1.0));
  } else if (altitude < 4500.0) {
    near = mix(t.g, t.b, (altitude - 2500.0) / 2000.0);
  } else {
    near = mix(t.b, 1.0, (altitude - 4500.0) / 4300.0);
  }
  return mix(far, near, weight);
}
