@group(2) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(2) @binding(1) var sky_sampler: sampler;
@group(2) @binding(2) var sky_transmittance: texture_2d<f32>;
@group(2) @binding(3) var sky_irradiance: texture_2d<f32>;
@group(2) @binding(4) var sky_surface: texture_3d<f32>;
@group(2) @binding(5) var sky_cloudMap: texture_2d<f32>;
@group(2) @binding(6) var<uniform> sky_cloud: cloud_Shadow;
@group(2) @binding(7) var sky_treeMap: texture_depth_2d_array;
@group(2) @binding(8) var sky_treeSampler: sampler_comparison;
@group(2) @binding(9) var<uniform> sky_trees: shadow_Params;

const sky_NIGHT = vec3f(0.1, 0.14, 0.23);
// Stands in for the light that bounces between terrain and foliage.
const sky_AMBIENT = 1.8;
const sky_GROUND = vec3f(0.22, 0.22, 0.14);

// Water, after Bruneton, Neyret and Holzschuch 2010, "Real-time Realistic Ocean
// Lighting using Seamless Transitions from Geometry to BRDF": Gaussian slopes of
// variance s2 per axis.

// Upwelling irradiance reflectance of deep and of shallow water.
const sky_DEEP = vec3f(0.004, 0.022, 0.05);
const sky_SHALLOW = vec3f(0.03, 0.13, 0.12);
// Extra light through the thin crest of a wave that has the sun behind it.
const sky_BACKLIT = vec3f(0.004, 0.05, 0.045);
const sky_FOAM = 0.55;
// Matches CLOUDS.base.
const sky_CLOUD_BASE = 1200.0;

// Sunlight that still arrives in full cloud shadow, scattered down through the cloud.
const sky_SHADE = 0.08;

// Extra skylight in cloud shadow, from the lit clouds around: without it a
// shaded noon reads as dusk.
fn sky_cloudLight(clearSun: vec3f, muS: f32, shadow: f32) -> vec3f {
  return clearSun * (0.1 * max(muS, 0.0) * (1.0 - shadow));
}

fn sky_erfc(x: f32) -> f32 {
  return 2.0 * exp(-x * x) / (2.319 * x + sqrt(4.0 + 1.52 * x * x));
}

// Smith shadowing of a direction at cosine c from the mean surface.
fn sky_lambda(c: f32, s2: f32) -> f32 {
  let v = c / sqrt(max(1.0 - c * c, 1e-6) * 2.0 * s2);
  return max(0.0, (exp(-v * v) - v * sqrt(sky_PI) * sky_erfc(v)) / (2.0 * v * sqrt(sky_PI)));
}

// Radiance of the sun glitter per unit of sun irradiance.
fn sky_glitter(l: vec3f, v: vec3f, n: vec3f, s2: f32) -> f32 {
  let half = normalize(l + v);
  let zH = max(dot(half, n), 0.05);
  let zL = max(dot(l, n), 0.01);
  let zV = max(dot(v, n), 0.01);
  let zH2 = zH * zH;
  let p = exp(-0.5 * (1.0 - zH2) / (zH2 * s2)) / (2.0 * sky_PI * s2);
  let fresnel = 0.02 + 0.98 * pow(clamp(1.0 - dot(v, half), 0.0, 1.0), 5.0);
  return fresnel * p / ((1.0 + sky_lambda(zL, s2) + sky_lambda(zV, s2)) * zV * zH2 * zH2 * 4.0);
}

// Sky radiance over reflected directions around dir, spread in elevation by the
// slopes. Directions below the horizon are bent up.
fn sky_reflection(dir: vec3f, up: vec3f, muS: f32, sigma: f32) -> vec3f {
  let mu = dot(dir, up);
  let spread = 2.0 * sigma;
  let above = max(mu, 0.0);
  let centre = sqrt(above * above + 0.5 * spread * spread);
  let flatDir = dir - up * mu;
  let flatSun = sky_u.sunDir - up * muS;
  let norm = sqrt(dot(flatDir, flatDir) * dot(flatSun, flatSun));
  let cosAzimuth = clamp(dot(flatDir, flatSun) / max(norm, 1e-6), -1.0, 1.0);
  let size = sky_SURFACE_SIZE;
  let x = sqrt(0.5 - 0.5 * cosAzimuth);
  let z = sign(muS) * sqrt(abs(muS)) * 0.5 + 0.5;
  let low = sqrt(clamp(centre - 0.7 * spread, 0.0, 1.0));
  let high = sqrt(clamp(centre + 0.7 * spread, 0.0, 1.0));
  let at = (vec3f(x, low, z) * (size - 1.0) + 0.5) / size;
  let y = (high * (size.y - 1.0) + 0.5) / size.y;
  return 0.5 * (textureSampleLevel(sky_surface, sky_sampler, at, 0.0).rgb
    + textureSampleLevel(sky_surface, sky_sampler, vec3f(at.x, y, at.z), 0.0).rgb);
}

// Outgoing radiance of water at camera + offset (metres). variance is the mean
// square slope the normal does not resolve; depth tints only the water's own
// light, the seabed is the caller's.
fn shade_water(normal: vec3f, vertical: vec3f, variance: f32, foam: f32, depth: f32, offset: vec3f) -> vec3f {
  let dist = length(offset);
  let v = -offset / dist;
  let l = sky_u.sunDir;
  var n = normalize(normal);
  // A facet seen from behind is hidden; show the one mirrored about the view.
  let back = dot(n, v);
  if (back < 0.0) { n -= 2.0 * back * v; }

  // The sun's disc bounds the lobe from below.
  let s2 = max(0.5 * variance + 0.25 * sky_SUN_ALPHA * sky_SUN_ALPHA, 2e-5);
  let sigma = sqrt(s2);
  let muS = dot(vertical, l);
  let shadow = cloud_shadow(sky_cloudMap, sky_sampler, sky_cloud, offset, 0.0);
  let trees = shadow_trees(sky_treeMap, sky_treeSampler, sky_trees, offset);
  let clearSun = sky_SUN_E * sky_sunTransmittance(0.0, muS);
  let sun = clearSun * (mix(sky_SHADE, 1.0, shadow) * trees);
  let clearSkyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(0.0, muS, vec2f(64.0, 16.0)), 0.0).rgb;
  let skyE = clearSkyE + sky_cloudLight(clearSun, muS, shadow);

  let nv = clamp(dot(n, v), 0.0, 1.0);
  let fresnel = 0.02 + 0.98 * pow(max(1.0 - nv, 1e-4), 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));
  // Starlight and airglow, which the sky table lacks.
  let mirror = reflect(-v, n);
  var reflected = sky_reflection(mirror, vertical, muS, sigma) + sky_NIGHT * 0.06;
  // Cloud where the reflected ray meets the cloud base, read from the shadow map.
  let rise = dot(mirror, vertical);
  let lift = max(rise, 0.06);
  let hit = offset + (mirror + vertical * (lift - rise)) * (sky_CLOUD_BASE / lift);
  // Thick cloud still passes some light, so full cover is reached early.
  let cover = min(1.25 * (1.0 - cloud_shadow(sky_cloudMap, sky_sampler, sky_cloud, hit, sky_CLOUD_BASE)), 1.0);
  let grey = (clearSun * (0.1 * max(muS, 0.0)) + clearSkyE + sky_NIGHT * 0.06) / sky_PI;
  reflected = mix(reflected, grey, cover);

  let light = sun * max(muS, 0.0) + skyE + sky_NIGHT;
  var body = mix(sky_DEEP, sky_SHALLOW, exp(-max(depth, 0.0) / 6.0)) * light / sky_PI;
  let facing = max(dot(n - vertical * dot(n, vertical), v), 0.0);
  let toSun = max(-dot(v, l), 0.0);
  body += sky_BACKLIT * sun * (facing * toSun * toSun * (1.0 - smoothstep(40.0, 250.0, dist)) / sky_PI);
  // The water's own colour comes from the sky above it, grey under cloud.
  body = mix(body, vec3f(dot(body, vec3f(0.2126, 0.7152, 0.0722))), 0.5 * cover);

  // The glitter is the sun's disc, so like the disc it is dimmed twice.
  var color = mix(body, reflected, fresnel) + min(clearSun * sky_glitter(l, v, n, s2), vec3f(2000.0)) * (shadow * shadow * trees);
  if (foam > 0.0) {
    let white = sky_FOAM / sky_PI * (sun * max(dot(n, l), 0.0) * step(0.0, muS) + sky_AMBIENT * skyE + sky_NIGHT);
    color = mix(color, white, min(foam, 1.0));
  }
  return color;
}

struct sky_Light {
  up: vec3f,
  muS: f32,       // cosine of the sun's angle from up
  clearSun: vec3f, // sun irradiance facing the sun, without cloud
  shadow: f32,    // share of sunlight that passes clouds and trees
  sun: vec3f,     // sun irradiance facing the sun, after that shadow
  skyE: vec3f,    // clear sky irradiance on level ground
  dome: vec3f,    // skylight on level ground, with light from lit clouds
}

// Light arriving at camera + offset (metres).
fn sky_lightAt(offset: vec3f) -> sky_Light {
  return sky_lightLifted(offset, 0.0);
}

// The tree shadow is looked up `lift` metres towards the sun, past a crown that
// would otherwise shade the surface standing in for it.
fn sky_lightLifted(offset: vec3f, lift: f32) -> sky_Light {
  let base = frame.camUp * frame.camRadius;
  let p = base + offset;
  let radius = length(p);
  let up = p / radius;
  let h = max(frame.camAltitude + dot(offset, 2.0 * base + offset) / (radius + frame.camRadius), 0.0) * 0.001;
  let muS = dot(up, sky_u.sunDir);
  let cloud = cloud_shadow(sky_cloudMap, sky_sampler, sky_cloud, offset, h * 1000.0);
  let trees = shadow_trees(sky_treeMap, sky_treeSampler, sky_trees, offset + sky_u.sunDir * lift);
  let clearSun = sky_SUN_E * sky_sunTransmittance(h, muS);
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(h, muS, vec2f(64.0, 16.0)), 0.0).rgb;
  return sky_Light(up, muS, clearSun, cloud * trees, clearSun * (mix(sky_SHADE, 1.0, cloud) * trees), skyE,
    sky_AMBIENT * skyE + sky_cloudLight(clearSun, muS, cloud));
}

// Share of the sky seen `depth` metres below the canopy top of a stand of
// `density` trees per square metre: a cylindrical hole as wide as the gap
// between neighbours (Bruneton and Neyret 2012, equations 9 and 12).
fn sky_standOpenness(density: f32, depth: f32) -> f32 {
  return 1.0 / (1.0 + 0.25 * depth * depth * density);
}

// Outgoing radiance of a surface point at camera + offset (metres).
fn shade_surface(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f) -> vec3f {
  return shade_occluded(albedo, roughness, normal, offset, 1.0, 0.0);
}

// shade_surface with only the share `open` of the sky in sight.
fn shade_occluded(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f, open: f32, lift: f32) -> vec3f {
  let light = sky_lightLifted(offset, lift);
  let n = normalize(normal);
  let l = sky_u.sunDir;
  let v = -normalize(offset);
  let nl = max(dot(n, l), 0.0);

  // Sky dome from above, sunlit ground from below.
  let facing = dot(n, light.up);
  let dome = light.dome * (0.65 + 0.35 * facing);
  let bounce = sky_GROUND * (light.sun * max(light.muS, 0.0) + light.skyE) * (0.5 - 0.5 * facing);
  let ambient = (dome + bounce) * open + sky_NIGHT;

  // GGX with a dielectric F0; the sun's size bounds the lobe from below.
  let half = normalize(l + v);
  let a = max(roughness * roughness, 0.012);
  let nh = max(dot(n, half), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let q = nh * nh * (a * a - 1.0) + 1.0;
  let D = a * a / (sky_PI * q * q);
  let V = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a), 1e-5);
  let F = 0.02 + 0.98 * pow(1.0 - max(dot(v, half), 0.0), 5.0);
  return albedo / sky_PI * (light.sun * nl + ambient) + min(light.clearSun * (light.shadow * nl * D * V * F), vec3f(2000.0));
}
