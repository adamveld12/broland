const sky_RAYLEIGH = vec3f(5.802e-3, 13.558e-3, 33.1e-3);
const sky_MIE_SCATTER = 3.996e-3;
const sky_MIE_EXTINCTION = 4.44e-3;
const sky_OZONE = vec3f(0.650e-3, 1.881e-3, 0.085e-3);
const sky_MIE_G = 0.8;

struct sky_Medium { rayleigh: vec3f, mie: f32, extinction: vec3f }

fn sky_medium(h: f32) -> sky_Medium {
  let alt = max(h, 0.0);
  let rayleigh = sky_RAYLEIGH * exp(-alt / 8.0);
  let dm = exp(-alt / 1.2);
  let ozone = sky_OZONE * max(0.0, 1.0 - abs(alt - 25.0) / 15.0);
  return sky_Medium(rayleigh, sky_MIE_SCATTER * dm, rayleigh + vec3f(sky_MIE_EXTINCTION * dm) + ozone);
}

// A view ray through the atmosphere. s is distance from the point of closest
// approach to the planet centre, which keeps far-away cameras precise.
struct sky_Ray {
  r: f32,
  mu: f32,
  perp: f32,
  s0: f32,
  s1: f32,
  hit: bool,
  ground: bool,
}

// sinv is length(cross(up, dir)): well conditioned where 1 - mu * mu is not.
fn sky_ray(h: f32, mu: f32, sinv: f32) -> sky_Ray {
  let r = sky_RG + h;
  let perp = r * sinv;
  var ray = sky_Ray(r, mu, perp, 0.0, 0.0, false, false);
  if (perp >= sky_RT) { return ray; }
  let top = sqrt((sky_RT - perp) * (sky_RT + perp));
  ray.s0 = max(-top, r * mu);
  ray.s1 = top;
  if (ray.s1 <= ray.s0) { return ray; }
  ray.hit = true;
  let ground = min(sky_RG, r - 0.002);
  if (mu < 0.0 && perp < ground) {
    ray.ground = true;
    ray.s1 = max(ray.s0, -sqrt((ground - perp) * (ground + perp)));
  }
  return ray;
}

fn sky_phaseRayleigh(nu: f32) -> f32 {
  return 3.0 / (16.0 * sky_PI) * (1.0 + nu * nu);
}

// Cornette-Shanks.
fn sky_phaseMie(nu: f32) -> f32 {
  let g = sky_MIE_G;
  let k = 3.0 / (8.0 * sky_PI) * (1.0 - g * g) / (2.0 + g * g);
  return k * (1.0 + nu * nu) / pow(max(1.0 + g * g - 2.0 * g * nu, 1e-4), 1.5);
}

struct sky_Light { L: vec3f, T: vec3f }

// warp: 0 even steps, 1 dense at the start, 2 dense at the end, 3 dense around
// closest approach.
fn sky_march(ray: sky_Ray, nu: f32, muS: f32, sStart: f32, sEnd: f32, steps: i32, warp: i32) -> sky_Light {
  var L = vec3f(0.0);
  var T = vec3f(1.0);
  let pr = sky_phaseRayleigh(nu);
  let pm = sky_phaseMie(nu);
  let len = sEnd - sStart;
  var prev = sStart;
  for (var i = 1; i <= steps; i++) {
    let x = f32(i) / f32(steps);
    var next = sStart + len * x;
    if (warp == 1) { next = sStart + len * x * x; }
    else if (warp == 2) { next = sEnd - len * (1.0 - x) * (1.0 - x); }
    else if (warp == 3) {
      // Quadratic in s about 0, spanning [sStart, sEnd].
      let a = sign(sStart) * sqrt(abs(sStart));
      let b = sign(sEnd) * sqrt(abs(sEnd));
      let q = mix(a, b, x);
      next = q * abs(q);
    }
    let dt = next - prev;
    let s = prev + 0.5 * dt;
    prev = next;
    if (dt <= 0.0) { continue; }
    let rp = sqrt(ray.perp * ray.perp + s * s);
    let t = s - ray.r * ray.mu;
    let h = rp - sky_RG;
    let muP = clamp((ray.r * muS + t * nu) / rp, -1.0, 1.0);
    let m = sky_medium(h);
    let multi = textureSampleLevel(sky_multi, sky_sampler, sky_sunTableUv(h, muP, vec2f(32.0)), 0.0).rgb;
    let S = sky_SUN_E * (sky_sunTransmittance(h, muP) * (m.rayleigh * pr + vec3f(m.mie * pm))
      + multi * (m.rayleigh + vec3f(m.mie)));
    let ext = max(m.extinction, vec3f(1e-9));
    let step = exp(-ext * dt);
    L += T * S * (1.0 - step) / ext;
    T *= step;
  }
  return sky_Light(L, T);
}
