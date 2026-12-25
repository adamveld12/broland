@group(2) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(2) @binding(1) var sky_sampler: sampler;
@group(2) @binding(2) var sky_transmittance: texture_2d<f32>;
@group(2) @binding(3) var sky_irradiance: texture_2d<f32>;
@group(2) @binding(4) var sky_surface: texture_3d<f32>;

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
  let sun = sky_SUN_E * sky_sunTransmittance(0.0, muS);
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(0.0, muS, vec2f(64.0, 16.0)), 0.0).rgb;

  let nv = clamp(dot(n, v), 0.0, 1.0);
  let fresnel = 0.02 + 0.98 * pow(max(1.0 - nv, 1e-4), 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));
  // Starlight and airglow, which the sky table lacks.
  let reflected = sky_reflection(reflect(-v, n), vertical, muS, sigma) + sky_NIGHT * 0.06;

  let light = sun * max(muS, 0.0) + skyE + sky_NIGHT;
  var body = mix(sky_DEEP, sky_SHALLOW, exp(-max(depth, 0.0) / 6.0)) * light / sky_PI;
  let facing = max(dot(n - vertical * dot(n, vertical), v), 0.0);
  let toSun = max(-dot(v, l), 0.0);
  body += sky_BACKLIT * sun * (facing * toSun * toSun * (1.0 - smoothstep(40.0, 250.0, dist)) / sky_PI);

  var color = mix(body, reflected, fresnel) + min(sun * sky_glitter(l, v, n, s2), vec3f(2000.0));
  if (foam > 0.0) {
    let white = sky_FOAM / sky_PI * (sun * max(dot(n, l), 0.0) * step(0.0, muS) + sky_AMBIENT * skyE + sky_NIGHT);
    color = mix(color, white, min(foam, 1.0));
  }
  return color;
}

// Outgoing radiance of a surface point at camera + offset (metres).
fn shade_surface(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f) -> vec3f {
  let base = frame.camUp * frame.camRadius;
  let p = base + offset;
  let radius = length(p);
  let up = p / radius;
  let h = max(frame.camAltitude + dot(offset, 2.0 * base + offset) / (radius + frame.camRadius), 0.0) * 0.001;
  let n = normalize(normal);
  let l = sky_u.sunDir;
  let v = -normalize(offset);
  let muS = dot(up, l);
  let sun = sky_SUN_E * sky_sunTransmittance(h, muS);
  let nl = max(dot(n, l), 0.0);

  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(h, muS, vec2f(64.0, 16.0)), 0.0).rgb;
  // Sky dome from above, sunlit ground from below.
  let facing = dot(n, up);
  let dome = sky_AMBIENT * skyE * (0.65 + 0.35 * facing);
  let bounce = sky_GROUND * (sun * max(muS, 0.0) + skyE) * (0.5 - 0.5 * facing);
  let ambient = dome + bounce + sky_NIGHT;

  // GGX with a dielectric F0; the sun's size bounds the lobe from below.
  let half = normalize(l + v);
  let a = max(roughness * roughness, 0.012);
  let nh = max(dot(n, half), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let q = nh * nh * (a * a - 1.0) + 1.0;
  let D = a * a / (sky_PI * q * q);
  let V = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a), 1e-5);
  let F = 0.02 + 0.98 * pow(1.0 - max(dot(v, half), 0.0), 5.0);
  return albedo / sky_PI * (sun * nl + ambient) + min(sun * (nl * D * V * F), vec3f(2000.0));
}
