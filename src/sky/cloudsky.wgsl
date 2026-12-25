// Clouds as the water reflects them, estimated from the cloud shadow map where a
// ray from sea level crosses the cloud base.

// Metres; the altitude the shadow map is built from.
const sky_CLOUD_BASE = 1300.0;

// Share of a ray hidden by cloud. `sea` is the camera offset of the ray's origin
// at sea level. Distant cloud fades into the air in front of it, so that the
// horizon stays the colour of the sky.
fn sky_cloudCover(map: texture_2d<f32>, samp: sampler, params: cloud_Shadow, sea: vec3f, up: vec3f, dir: vec3f) -> f32 {
  let r = sky_RG * 1000.0;
  let rise = max(dot(dir, up), 0.0);
  let k = sky_CLOUD_BASE * (2.0 * r + sky_CLOUD_BASE);
  let t = k / (r * rise + sqrt(r * r * rise * rise + k));
  let lit = cloud_shadow(map, samp, params, sea + dir * t, sky_CLOUD_BASE);
  // Thick cloud still passes some light, so full cover is reached early.
  return min(1.25 * (1.0 - lit), 1.0) * exp(-min(t / 60000.0, 20.0));
}

// Mean radiance of the clouds in view, matched by eye to the rendered ones.
fn sky_cloudRadiance(clearSun: vec3f, muS: f32, skyE: vec3f) -> vec3f {
  return (clearSun * (0.1 + 0.4 * max(muS, 0.0)) + skyE) / sky_PI;
}
