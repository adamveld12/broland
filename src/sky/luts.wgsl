// Tables of the air, made again when it changes.
@group(0) @binding(0) var sky_sampler: sampler;
@group(0) @binding(1) var sky_transmittance: texture_2d<f32>;
@group(0) @binding(2) var sky_multi: texture_2d<f32>;
@group(0) @binding(3) var sky_out: texture_storage_2d<rgba16float, write>;

@group(0) @binding(5) var<uniform> sky_u: sky_Uniforms;

@compute @workgroup_size(8, 8)
fn sky_computeTransmittance(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(sky_out));
  let x = vec2f(id.xy) / (size - 1.0);
  let H = sqrt(sky_u.height * (2.0 * sky_RG + sky_u.height));
  let rho = H * x.y;
  let r = sqrt(rho * rho + sky_RG * sky_RG);
  let h = rho * rho / (r + sky_RG);
  let dmin = sky_u.height - h;
  let d = dmin + x.x * (rho + H - dmin);
  var mu = 1.0;
  if (d > 0.0) { mu = clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0); }
  var depth = vec3f(0.0);
  let dt = d / 64.0;
  for (var i = 0; i < 64; i++) {
    let t = (f32(i) + 0.5) * dt;
    let hp = h + (t * t + 2.0 * r * mu * t) / (sqrt(r * r + t * t + 2.0 * r * mu * t) + r);
    depth += sky_medium(hp).extinction * dt;
  }
  textureStore(sky_out, id.xy, vec4f(exp(-depth), 1.0));
}

// Even directions on the sphere, or on the upper hemisphere when up is set.
fn sky_direction(i: i32, n: i32, up: bool) -> vec3f {
  var z = 1.0 - 2.0 * (f32(i) + 0.5) / f32(n);
  if (up) { z = 1.0 - (f32(i) + 0.5) / f32(n); }
  let a = 2.39996323 * f32(i);
  let s = sqrt(max(0.0, 1.0 - z * z));
  return vec3f(s * cos(a), s * sin(a), z);
}

@compute @workgroup_size(8, 8)
fn sky_computeMulti(@builtin(global_invocation_id) id: vec3u) {
  let x = vec2f(id.xy) / (vec2f(textureDimensions(sky_out)) - 1.0);
  let muS = x.x * 2.0 - 1.0;
  let h = clamp(x.y * sky_u.height, 0.01, sky_u.height - 0.01);
  let sun = vec3f(sqrt(max(0.0, 1.0 - muS * muS)), 0.0, muS);
  var second = vec3f(0.0);
  var transfer = vec3f(0.0);
  for (var k = 0; k < 64; k++) {
    let dir = sky_direction(k, 64, false);
    let ray = sky_ray(h, dir.z, length(dir.xy));
    let dt = (ray.s1 - ray.s0) / 20.0;
    var T = vec3f(1.0);
    var L = vec3f(0.0);
    var F = vec3f(0.0);
    for (var i = 0; i < 20; i++) {
      let s = ray.s0 + (f32(i) + 0.5) * dt;
      let rp = sqrt(ray.perp * ray.perp + s * s);
      let t = s - ray.r * ray.mu;
      let hp = rp - sky_RG;
      let muP = clamp((ray.r * muS + t * dot(dir, sun)) / rp, -1.0, 1.0);
      let m = sky_medium(hp);
      let scatter = m.rayleigh + m.mie;
      let ext = max(m.extinction, vec3f(1e-9));
      let step = exp(-ext * dt);
      let integral = T * (1.0 - step) / ext;
      L += integral * scatter * sky_sunTransmittance(hp, muP) / (4.0 * sky_PI);
      F += integral * scatter;
      T *= step;
    }
    if (ray.ground) {
      let t = ray.s1 - ray.r * ray.mu;
      let muP = clamp((ray.r * muS + t * dot(dir, sun)) / sky_RG, -1.0, 1.0);
      L += T * sky_sunTransmittance(0.0, muP) * max(muP, 0.0) * sky_u.ground / sky_PI;
    }
    second += L / 64.0;
    transfer += F / 64.0;
  }
  // In thick air that absorbs nothing hardly any light gets lost, and the sum of
  // the bounces would run away.
  textureStore(sky_out, id.xy, vec4f(second / (1.0 - min(transfer, vec3f(0.97))), 1.0));
}

@group(0) @binding(4) var sky_outSurface: texture_storage_3d<rgba16float, write>;

// Inverse of the lookup in shade_water.
@compute @workgroup_size(4, 4, 4)
fn sky_computeSurfaceSky(@builtin(global_invocation_id) id: vec3u) {
  let x = vec3f(id) / (sky_SURFACE_SIZE - 1.0);
  let cosAzimuth = 1.0 - 2.0 * x.x * x.x;
  let mu = x.y * x.y;
  let w = x.z * 2.0 - 1.0;
  let muS = w * abs(w);
  let ce = sqrt(max(0.0, 1.0 - mu * mu));
  let nu = mu * muS + ce * cosAzimuth * sqrt(max(0.0, 1.0 - muS * muS));
  let ray = sky_ray(0.0005, mu, ce);
  textureStore(sky_outSurface, id, vec4f(sky_march(ray, nu, muS, ray.s0, ray.s1, 32, 1).L, 1.0));
}

// Sky irradiance on a horizontal surface.
@compute @workgroup_size(8, 8)
fn sky_computeIrradiance(@builtin(global_invocation_id) id: vec3u) {
  let x = vec2f(id.xy) / (vec2f(textureDimensions(sky_out)) - 1.0);
  let muS = x.x * 2.0 - 1.0;
  let h = clamp(x.y * sky_u.height, 0.01, sky_u.height - 0.01);
  let sun = vec3f(sqrt(max(0.0, 1.0 - muS * muS)), 0.0, muS);
  var E = vec3f(0.0);
  for (var k = 0; k < 64; k++) {
    let dir = sky_direction(k, 64, true);
    let ray = sky_ray(h, dir.z, length(dir.xy));
    E += sky_march(ray, dot(dir, sun), muS, ray.s0, ray.s1, 20, 1).L * dir.z * 2.0 * sky_PI / 64.0;
  }
  textureStore(sky_out, id.xy, vec4f(E, 1.0));
}

@group(0) @binding(6) var<storage, read_write> sky_curve: array<f32>;

// Brightness of level ground at sea level by the sun's cosine, -1 to 1, for the
// exposure. The irradiance table stands in for sky_multi.
@compute @workgroup_size(64)
fn sky_computeCurve(@builtin(global_invocation_id) id: vec3u) {
  let muS = f32(id.x) / 63.0 * 2.0 - 1.0;
  let sky = textureSampleLevel(sky_multi, sky_sampler, sky_sunTableUv(0.0, muS, vec2f(64.0, 16.0)), 0.0).rgb;
  let sun = sky_SUN_E * sky_sunTransmittance(0.0, muS) * max(muS, 0.0);
  sky_curve[id.x] = dot(sun + sky, vec3f(0.2126, 0.7152, 0.0722));
}
