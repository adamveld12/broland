// Distances in the atmosphere code are kilometres.
// The foot of the air, from which frame.camAltitude is measured too.
const sky_RG = (body_RADIUS + body_AIR_FLOOR) / 1000.0;
const sky_PI = 3.14159265359;
// Sunlight above the air, linear sRGB of luminance 10: the extraterrestrial
// spectrum of ASTM G173-03 weighted by the CIE 1931 2 degree observer.
const sky_SUN_E = vec3f(10.97, 9.77, 9.43);
// Angular radius of the sun seen from the planet.
const sky_SUN_ALPHA = 0.00465;
const sky_VIEW_SIZE = vec2f(192.0, 108.0);

// The least share of the light on a cloud deck that reaches the ground below.
const sky_DECK = 0.17;

fn sky_deck(light: f32) -> f32 {
  return sqrt(sqrt(pow(light, 4.0) + pow(sky_DECK, 4.0)));
}

struct sky_Uniforms {
  // Planet to sun. Differs from frame.sunDir away from the planet.
  sunDir: vec3f,
  sunAlpha: f32,
  // Camera to sun.
  sunView: vec3f,
  sunDist: f32,
  toInertial: mat3x3f,
  exposure: f32,
  // The water's sky map as last built: its x axis and vertical, the cosine of
  // the sun from that vertical and the camera's altitude in metres.
  mapX: vec3f,
  mapMuS: f32,
  mapUp: vec3f,
  mapAltitude: f32,
  // The air, as Air.pack writes it: per kilometre, and kilometres.
  rayleigh: vec3f,
  rayleighFalloff: f32,
  mieScatter: vec3f,
  mieFalloff: f32,
  mieExtinction: vec3f,
  height: f32, // top of the atmosphere
  mieG: vec3f,
  ground: f32, // albedo of the ground under the air
  absorption: vec3f,
  absorptionAltitude: f32,
  night: vec3f, // light on the ground at night
  absorptionReach: f32,
  shafts: f32, // 1 while mountains and clouds shade the air
  seconds: f32, // of real time, wrapped to one hour
  twinkle: f32, // 0 for those who want things to keep still
  aurora: f32, // 1 while some may be in view
  // Up to four lightning flashes: metres from the camera, and brightness 0 to 1,
  // the lit ones first.
  flashX: vec4f,
  flashY: vec4f,
  flashZ: vec4f,
  flashLight: vec4f,
  // Fog on the ground: extinction per metre at its foot, the foot's altitude and
  // the metres in which it thins out, and the share of the sun on it.
  fog: vec4f,
  // The main light, the sun or at night a moon: what reaches a face turned to it
  // and what the air scatters of it, as shares of the sun's.
  light: vec3f,
  cityGlow: f32, // 1 while lights of cities may show in the air
  airLight: vec3f,
  // A body that may be hiding the sun: from the camera to it, and its radius,
  // metres, 0 for none; and what is left of the light in the middle of its shadow.
  occluder: vec4f,
  umbra: vec3f,
}

// The share of the sun's light, by colour, that an eclipse leaves at camera + offset.
fn sky_eclipse(offset: vec3f) -> vec3f {
  if (sky_u.occluder.w <= 0.0) { return vec3f(1.0); }
  let share = eclipse_share(sky_u.sunDir, sky_u.sunAlpha, sky_u.occluder.xyz - offset, sky_u.occluder.w);
  return mix(vec3f(1.0), sky_u.umbra, share);
}

// The same for the sky and air there, which the land around the shadow still lights.
fn sky_skylit(offset: vec3f) -> vec3f {
  return max(sky_eclipse(offset), vec3f(0.02));
}

// Bruneton's (altitude, zenith cosine) mapping, written in terms of altitude so
// that no large radii are subtracted.
fn sky_transmittanceUv(h: f32, mu: f32) -> vec2f {
  let ht = sky_u.height;
  let alt = clamp(h, 0.0, ht);
  let r = sky_RG + alt;
  let H = sqrt(ht * (2.0 * sky_RG + ht));
  let rho = sqrt(alt * (2.0 * sky_RG + alt));
  let top = (ht - alt) * (2.0 * sky_RG + ht + alt);
  let disc = sqrt(max(r * r * mu * mu + top, 0.0));
  var d = disc - r * mu;
  if (mu > 0.0) { d = top / max(r * mu + disc, 1e-6); }
  let dmin = ht - alt;
  let x = clamp((d - dmin) / max(rho + H - dmin, 1e-6), 0.0, 1.0);
  return (vec2f(x, rho / H) * vec2f(255.0, 63.0) + 0.5) / vec2f(256.0, 64.0);
}

// Angle of the geometric horizon below the horizontal.
fn sky_dip(h: f32) -> f32 {
  return atan2(sqrt(h * (2.0 * sky_RG + h)), sky_RG);
}

// Transmittance towards the sun, including the planet's own shadow.
fn sky_sunTransmittance(h: f32, muS: f32) -> vec3f {
  // A small moon has no air, and no ball to be hidden by: its slopes and long shadows make its night, but for walls far beyond them.
  if (!body_ROUND) { return vec3f(smoothstep(-0.4, -0.25, muS)); }
  let alt = max(h, 0.0);
  let horizon = -sqrt(alt * (2.0 * sky_RG + alt)) / (sky_RG + alt);
  let visible = smoothstep(-sky_SUN_ALPHA, sky_SUN_ALPHA, muS - horizon);
  return visible * textureSampleLevel(sky_transmittance, sky_sampler, sky_transmittanceUv(alt, max(muS, horizon)), 0.0).rgb;
}

// Sky seen from sea level for any sun, which the water reflects where its sky
// map does not apply: texels over (half-angle sine
// of the azimuth from the sun, root of the view zenith cosine, signed root of
// the sun's), dense at the sun, the horizon and at sunset.
const sky_SURFACE_SIZE = vec3f(32.0, 32.0, 32.0);

// (muS, altitude) mapping of the multiple-scattering and irradiance tables.
fn sky_sunTableUv(h: f32, muS: f32, size: vec2f) -> vec2f {
  let x = vec2f(muS * 0.5 + 0.5, h / sky_u.height);
  return (clamp(x, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size;
}
