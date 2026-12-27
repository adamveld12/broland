// Sky radiance at sea level under the camera, which the water reflects, as in
// Bruneton, Neyret and Holzschuch 2010, "Real-time Realistic Ocean Lighting
// using Seamless Transitions from Geometry to BRDF": a stereographic map about
// the vertical (skymap.glsl of their demo), with x along sky_u.mapX.
@group(0) @binding(0) var<uniform> sky_u: sky_Uniforms;
@group(0) @binding(1) var sky_sampler: sampler;
@group(0) @binding(2) var sky_transmittance: texture_2d<f32>;
@group(0) @binding(3) var sky_multi: texture_2d<f32>;
@group(0) @binding(4) var sky_irradiance: texture_2d<f32>;
@group(0) @binding(5) var sky_cloudMap: texture_2d<f32>;
@group(0) @binding(6) var<uniform> sky_cloud: cloud_Shadow;
// Clear sky over (azimuth from the sun, root of the zenith cosine): smooth
// enough to march at this size, then spread over the map.
@group(0) @binding(7) var sky_strip: texture_2d<f32>;
@group(0) @binding(8) var sky_finer: texture_2d<f32>;

const sky_STRIP_SIZE = vec2f(96.0, 64.0);
const sky_MAP_SIZE = 512.0;

@vertex
fn sky_fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
}

@fragment
fn sky_mapStrip(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let x = (pos.xy - 0.5) / (sky_STRIP_SIZE - 1.0);
  let mu = x.y * x.y;
  let ce = sqrt(max(0.0, 1.0 - mu * mu));
  let muS = sky_u.mapMuS;
  let nu = mu * muS + ce * cos(x.x * sky_PI) * sqrt(max(0.0, 1.0 - muS * muS));
  let ray = sky_ray(0.0005, mu, ce);
  return vec4f(sky_march(ray, nu, muS, ray.s0, ray.s1, 32, 1).L * sky_u.airLight, 1.0);
}

@fragment
fn sky_map(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var u = (pos.xy / sky_MAP_SIZE - 0.5) * 2.2;
  var l = dot(u, u);
  let muS = sky_u.mapMuS;
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(0.0, muS, vec2f(64.0, 16.0)), 0.0).rgb * sky_u.light;
  if (l > 1.02) {
    // Below the horizon: average Fresnel times average sky radiance, for the
    // light reflected more than once between waves.
    return vec4f(skyE / sky_PI * 0.17 * sky_u.airLight / max(sky_u.light, vec3f(1e-9)), 1.0);
  }
  if (l > 1.0) {
    u /= l;
    l = 1.0 / l;
  }
  let r = vec3f(2.0 * u, 1.0 - l) / (1.0 + l);

  let up = sky_u.mapUp;
  let x = sky_u.mapX;
  let y = cross(up, x);
  let sun = vec2f(dot(sky_u.sunDir, x), dot(sky_u.sunDir, y));
  let norm = sqrt(dot(r.xy, r.xy) * dot(sun, sun));
  let cosAzimuth = clamp(dot(r.xy, sun) / max(norm, 1e-6), -1.0, 1.0);
  let at = vec2f(acos(cosAzimuth) / sky_PI, sqrt(max(r.z, 0.0)));
  var color = textureSampleLevel(sky_strip, sky_sampler, (at * (sky_STRIP_SIZE - 1.0) + 0.5) / sky_STRIP_SIZE, 0.0).rgb;

  let dir = x * r.x + y * r.y + up * r.z;
  let cover = sky_cloudCover(sky_cloudMap, sky_sampler, sky_cloud, -up * sky_u.mapAltitude, up, dir);
  let clearSun = sky_SUN_E * sky_u.light * sky_sunTransmittance(0.0, muS);
  color = mix(color, sky_cloudRadiance(clearSun, muS, skyE), cover);
  return vec4f(color, 1.0);
}

@group(0) @binding(9) var<storage, read_write> sky_metered: f32;

// Share of the clear sky's light that reaches level ground around the camera,
// within about a kilometre, for the exposure.
@compute @workgroup_size(1)
fn sky_meter() {
  let y = cross(sky_u.mapUp, sky_u.mapX);
  var sum = 0.0;
  for (var i = 0; i < 16; i++) {
    let angle = f32(i) * 2.399963;
    let at = 1000.0 * sqrt((f32(i) + 0.5) / 16.0) * (cos(angle) * sky_u.mapX + sin(angle) * y);
    sum += sky_deck(cloud_light(sky_cloudMap, sky_sampler, sky_cloud, at, sky_u.mapAltitude).y);
  }
  sky_metered = sum / 16.0;
}

@fragment
fn sky_mapMip(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // The centre of a half-size texel falls between four finer ones.
  return textureSampleLevel(sky_finer, sky_sampler, pos.xy * 2.0 / vec2f(textureDimensions(sky_finer)), 0.0);
}
