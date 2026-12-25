@group(2) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(2) @binding(1) var sky_sampler: sampler;
@group(2) @binding(2) var sky_transmittance: texture_2d<f32>;
@group(2) @binding(3) var sky_irradiance: texture_2d<f32>;

const sky_NIGHT = vec3f(0.03, 0.04, 0.065);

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
  let openness = 0.5 + 0.5 * dot(n, up);
  let bounce = 0.2 * (sun * max(muS, 0.0) + skyE) * (1.0 - openness);
  let ambient = skyE * openness + bounce + sky_NIGHT;

  // GGX with a water/dielectric F0; the sun's size bounds the lobe from below.
  let half = normalize(l + v);
  let a = max(roughness * roughness, 0.012);
  let nh = max(dot(n, half), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let q = nh * nh * (a * a - 1.0) + 1.0;
  let D = a * a / (sky_PI * q * q);
  let V = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a), 1e-5);
  let F = 0.02 + 0.98 * pow(1.0 - max(dot(v, half), 0.0), 5.0);
  // Sky reflection from the average sky radiance; roughness lowers the grazing peak.
  let glossy = (1.0 - roughness) * (1.0 - roughness);
  let Fv = 0.02 + (max(1.0 - 3.0 * roughness, 0.02) - 0.02) * pow(1.0 - nv, 5.0);

  return albedo / sky_PI * (sun * nl + ambient)
    + min(sun * (nl * D * V * F), vec3f(2000.0))
    + skyE / sky_PI * (Fv * glossy);
}
