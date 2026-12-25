@group(2) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(2) @binding(1) var sky_sampler: sampler;
@group(2) @binding(2) var sky_transmittance: texture_2d<f32>;
@group(2) @binding(3) var sky_irradiance: texture_2d<f32>;
@group(2) @binding(4) var sky_view: texture_2d<f32>;

const sky_NIGHT = vec3f(0.1, 0.14, 0.23);
// Stands in for the light that bounces between terrain and foliage.
const sky_AMBIENT = 1.8;
const sky_GROUND = vec3f(0.22, 0.22, 0.14);

// Sky radiance towards dir, seen from the surface. The table holds the sky as
// seen from the camera, so it serves only while the camera is low; higher up
// this hands over to the average radiance.
fn sky_reflected(dir: vec3f, up: vec3f, average: vec3f) -> vec3f {
  let camH = max(frame.camAltitude * 0.001, 0.0005);
  let far = smoothstep(2.0, 20.0, camH);
  if (far >= 1.0) { return average; }
  let dip = sky_dip(camH);
  let elevation = asin(clamp(dot(dir, up), 0.01, 1.0));
  let v = 0.5 - 0.5 * sqrt(clamp((elevation + dip) / (sky_PI * 0.5 + dip), 0.0, 1.0));
  let flatDir = dir - up * dot(dir, up);
  let flatSun = sky_u.sunDir - up * dot(sky_u.sunDir, up);
  let norm = sqrt(dot(flatDir, flatDir) * dot(flatSun, flatSun));
  let azimuth = acos(clamp(dot(flatDir, flatSun) / max(norm, 1e-6), -1.0, 1.0));
  let u = (azimuth / sky_PI * (sky_VIEW_SIZE.x - 1.0) + 0.5) / sky_VIEW_SIZE.x;
  let uv = vec2f(u, min(v, 0.5 - 0.5 / sky_VIEW_SIZE.y));
  return mix(textureSampleLevel(sky_view, sky_sampler, uv, 0.0).rgb, average, far);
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

  // GGX with a water/dielectric F0; the sun's size bounds the lobe from below.
  let half = normalize(l + v);
  let a = max(roughness * roughness, 0.012);
  let nh = max(dot(n, half), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let q = nh * nh * (a * a - 1.0) + 1.0;
  let D = a * a / (sky_PI * q * q);
  let V = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a), 1e-5);
  let F = 0.02 + 0.98 * pow(1.0 - max(dot(v, half), 0.0), 5.0);
  var color = albedo / sky_PI * (sun * nl + ambient) + min(sun * (nl * D * V * F), vec3f(2000.0));
  // Mirror-like surfaces (water) reflect the sky; rough ones are covered by the dome.
  if (roughness < 0.3) {
    // Roughness lowers the grazing peak.
    let Fv = 0.02 + (max(1.0 - 3.0 * roughness, 0.02) - 0.02) * pow(1.0 - nv, 5.0);
    color = color * (1.0 - Fv) + Fv * sky_reflected(reflect(-v, n), up, skyE / sky_PI);
  }
  return color;
}
