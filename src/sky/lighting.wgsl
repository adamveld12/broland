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
@group(2) @binding(10) var sky_skyMap: texture_2d<f32>;
@group(2) @binding(11) var sky_skyMapSampler: sampler;
@group(2) @binding(13) var sky_reliefMap: texture_2d_array<f32>;
@group(2) @binding(14) var<uniform> sky_relief: relief_Params;
// src/precipitation's, for sky_weather: vertex stages only, so that they do not
// count against the textures a fragment stage may sample.
@group(2) @binding(16) var<uniform> precip_params: precip_Params;
@group(2) @binding(17) var precip_weather: texture_cube<f32>;
@group(2) @binding(18) var precip_climate: texture_cube<f32>;
@group(2) @binding(19) var precip_history: texture_cube<f32>;
@group(2) @binding(20) var precip_sampler: sampler;

// Water, after Bruneton, Neyret and Holzschuch 2010, "Real-time Realistic Ocean
// Lighting using Seamless Transitions from Geometry to BRDF", following
// ocean.glsl of their demo (licence in ../ocean/LICENSE): Gaussian slopes of
// variance s2 along the axes tx and ty of the surface.

// Upwelling irradiance reflectance of deep and of shallow water.
const sky_SEA = vec3f(10.0, 40.0, 120.0) / 255.0 * 0.1;
const sky_SHALLOW = vec3f(0.03, 0.13, 0.12);
const sky_FOAM = 0.55;
// Fresh snow, the colour of the terrain's permanent snow.
const sky_SNOW = vec3f(0.74, 0.76, 0.8);

// Assumes x > 0.
fn sky_erfc(x: f32) -> f32 {
  return 2.0 * exp(-min(x * x, 80.0)) / (2.319 * x + sqrt(4.0 + 1.52 * x * x));
}

// Smith shadowing of a direction at cosine c from the mean surface.
fn sky_lambda(c: f32, s2: f32) -> f32 {
  let v = c / sqrt(max(1.0 - c * c, 1e-6) * (2.0 * s2));
  return max(0.0, (exp(-min(v * v, 80.0)) - v * sqrt(sky_PI) * sky_erfc(v)) / (2.0 * v * sqrt(sky_PI)));
}

// Radiance of the sun glitter per unit of sun irradiance.
fn sky_reflectedSun(l: vec3f, v: vec3f, n: vec3f, tx: vec3f, ty: vec3f, s2: vec2f) -> f32 {
  let h = normalize(l + v);
  let zL = dot(l, n);
  let zV = dot(v, n);
  let zH = dot(h, n);
  let zH2 = max(zH * zH, 1e-6);
  let hx = dot(h, tx);
  let hy = dot(h, ty);
  let p = exp(-min(0.5 * (hx * hx / s2.x + hy * hy / s2.y) / zH2, 80.0)) / (2.0 * sky_PI * sqrt(s2.x * s2.y));

  // The original takes 1 / (1 + atan^2) for the squared cosine of the azimuth.
  let tanV = atan2(dot(v, ty), dot(v, tx) + 1e-9);
  let cosV2 = 1.0 / (1.0 + tanV * tanV);
  let sV2 = s2.x * cosV2 + s2.y * (1.0 - cosV2);
  let tanL = atan2(dot(l, ty), dot(l, tx) + 1e-9);
  let cosL2 = 1.0 / (1.0 + tanL * tanL);
  let sL2 = s2.x * cosL2 + s2.y * (1.0 - cosL2);

  let fresnel = 0.02 + 0.98 * pow(clamp(1.0 - dot(v, h), 0.0, 1.0), 5.0);
  let cL = max(zL, 0.01);
  let cV = max(zV, 0.01);
  return fresnel * p / ((1.0 + sky_lambda(cL, sL2) + sky_lambda(cV, sV2)) * cV * zH2 * zH2 * 4.0);
}

// v in wind space (x downwind, z up); cosV is its cosine from the normal.
fn sky_meanFresnel(v: vec3f, cosV: f32, s2: vec2f) -> f32 {
  let t = v.xy * v.xy / max(1.0 - v.z * v.z, 1e-6);
  let sigma = sqrt(dot(t, s2));
  return pow(clamp(1.0 - cosV, 1e-6, 1.0), 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));
}

// Stereographic sky map coordinates of v reflected by the facet of slope zeta.
// All vectors in the map's space, z up.
fn sky_mapPoint(zeta: vec2f, v: vec3f, n: vec3f, tx: vec3f, ty: vec3f) -> vec2f {
  let f = normalize(vec3f(-zeta, 1.0));
  let facet = f.x * tx + f.y * ty + f.z * n;
  let r = 2.0 * dot(facet, v) * facet - v;
  // A ray sent below the horizon meets another wave, which sends it up again.
  // The map is dark there, and would speckle steep water.
  return r.xy / (1.0 + abs(r.z));
}

// Sky radiance over the directions the slopes reflect to, by anisotropic
// filtering of the sky map.
fn sky_meanSkyRadiance(v: vec3f, n: vec3f, tx: vec3f, ty: vec3f, s2: vec2f) -> vec3f {
  const eps = 0.001;
  const scale = 0.5 / 1.1;
  let u0 = sky_mapPoint(vec2f(0.0), v, n, tx, ty);
  let dux = 2.0 * (sky_mapPoint(vec2f(eps, 0.0), v, n, tx, ty) - u0) / eps * sqrt(s2.x);
  let duy = 2.0 * (sky_mapPoint(vec2f(0.0, eps), v, n, tx, ty) - u0) / eps * sqrt(s2.y);
  return textureSampleGrad(sky_skyMap, sky_skyMapSampler, u0 * scale + 0.5, dux * scale, duy * scale).rgb;
}

// Sky radiance over reflected directions around dir, spread in elevation by the
// slopes, for any sun angle. Directions below the horizon are bent up.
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
  return 0.5 * sky_u.airLight * (textureSampleLevel(sky_surface, sky_sampler, at, 0.0).rgb
    + textureSampleLevel(sky_surface, sky_sampler, vec3f(at.x, y, at.z), 0.0).rgb);
}

// Outgoing radiance of water at camera + offset (metres). wind is the unit slope
// x axis; variance is the slope variance along and across it that the normal does
// not resolve; depth tints only the water's own light, the seabed is the caller's.
fn shade_water(normal: vec3f, vertical: vec3f, wind: vec3f, variance: vec2f, foam: f32, depth: f32, offset: vec3f) -> vec3f {
  let v = -normalize(offset);
  let l = sky_u.sunDir;
  var n = normalize(normal);
  // Backfacing normals are reflected about the view.
  if (dot(v, n) < 0.0) { n = reflect(n, v); }

  let side = cross(vertical, wind);
  let ty = normalize(side * dot(n, vertical) - vertical * dot(n, side));
  let tx = cross(ty, n);
  let s2 = max(variance, vec2f(2e-5));
  let fresnel = 0.02 + 0.98 * sky_meanFresnel(vec3f(dot(v, wind), dot(v, side), dot(v, vertical)), dot(v, n), s2);
  let light = sky_lightAt(offset);
  let muS = light.muS;

  // The sky map holds near the sun angle it was built for; higher up and toward
  // other sun angles the table for any sun takes over.
  let near = (1.0 - smoothstep(3000.0, 10000.0, frame.camAltitude)) * (1.0 - smoothstep(0.01, 0.05, abs(muS - sky_u.mapMuS)));
  var reflected = vec3f(0.0);
  if (near > 0.0) {
    let x = normalize(sky_u.mapX - vertical * dot(sky_u.mapX, vertical));
    let toMap = mat3x3f(x, cross(vertical, x), vertical);
    reflected = near * sky_skylit(offset) * sky_meanSkyRadiance(v * toMap, n * toMap, tx * toMap, ty * toMap, s2);
  }
  if (near < 1.0) {
    let mirror = reflect(-v, n);
    let table = sky_reflection(mirror, vertical, muS, sqrt(0.5 * (s2.x + s2.y))) * sky_skylit(offset);
    let cover = sky_cloudCover(sky_cloudMap, sky_sampler, sky_cloud, offset, vertical, mirror);
    reflected += (1.0 - near) * mix(table, sky_cloudRadiance(light.clearSun, muS, light.skyE), cover);
  }
  // Starlight and airglow, which the sky tables lack.
  reflected += sky_u.night * 0.06 + sky_flashLight(offset, vertical, 0.06, 0.0);

  // Deep water is lit by the sky alone, dimmed by cloud and in shadow; the
  // shallows also by the sun.
  let deep = sky_SEA * (light.skyE * (light.through * mix(0.5, 1.0, light.solid)) + sky_u.night);
  let shallow = sky_SHALLOW * (light.sun * max(muS, 0.0) + light.diffuse + sky_u.night);
  let body = mix(deep, shallow, exp(-max(depth, 0.0) / 6.0)) / sky_PI;

  let glitter = min(light.sun * sky_reflectedSun(l, v, n, tx, ty, s2), vec3f(2000.0));
  var color = mix(body, reflected, fresnel) + glitter;
  if (foam > 0.0) {
    let white = sky_FOAM / sky_PI * (light.sun * max(dot(n, l), 0.0) * step(0.0, muS) + light.diffuse + sky_u.night);
    color = mix(color, white, min(foam, 1.0));
  }
  return color;
}

struct sky_Light {
  up: vec3f,
  muS: f32,       // cosine of the sun's angle from up
  clearSun: vec3f, // sun irradiance facing the sun, without cloud
  shadow: f32,    // share of sunlight that comes straight through clouds, trees and terrain
  solid: f32,     // the same through trees and terrain alone
  through: f32,   // share of the light on the clouds that gets through them
  sun: vec3f,     // sun irradiance facing the sun, after that shadow
  skyE: vec3f,    // clear sky irradiance on level ground, less what terrain hides
  diffuse: vec3f, // irradiance on level ground from the sky and through the clouds
  beam: f32,      // share of sunlight that comes through clouds and terrain, whatever the trees do
}

// The irradiance of the lightning flashes at camera + offset: the share `around`
// from all sides, and `facing` more on a face whose normal points at the flash. No shadows.
fn sky_flashLight(offset: vec3f, normal: vec3f, around: f32, facing: f32) -> vec3f {
  if (sky_u.flashLight.x <= 0.0) { return vec3f(0.0); }
  let x = sky_u.flashX - offset.x;
  let y = sky_u.flashY - offset.y;
  let z = sky_u.flashZ - offset.z;
  let d2 = x * x + y * y + z * z;
  let facing4 = max((x * normal.x + y * normal.y + z * normal.z) * inverseSqrt(max(d2, vec4f(1.0))), vec4f(0.0));
  return sky_FLASH * (2.5 * dot(sky_u.flashLight / (1.0 + d2 / 1.6e7), around + facing * facing4));
}

const sky_FLASH = vec3f(0.75, 0.82, 1.0);

// Light arriving at camera + offset (metres).
fn sky_lightAt(offset: vec3f) -> sky_Light {
  return sky_lightLifted(offset, 0.0);
}

// The tree shadow is looked up `lift` metres towards the sun, past a crown that
// would otherwise shade the surface standing in for it.
fn sky_lightLifted(offset: vec3f, lift: f32) -> sky_Light {
  return sky_lightShaded(offset, lift, true);
}

// sky_lightLifted, without the tree shadow lookup where `trees` is false.
fn sky_lightShaded(offset: vec3f, lift: f32, trees: bool) -> sky_Light {
  let base = frame.camUp * frame.camRadius;
  let p = base + offset;
  let radius = length(p);
  let up = body_up(p / radius);
  let h = max(frame.camAltitude + dot(offset, 2.0 * base + offset) / (radius + frame.camRadius), 0.0) * 0.001;
  let muS = dot(up, sky_u.sunDir);
  // x: straight through, y: straight or scattered.
  let cloud = cloud_light(sky_cloudMap, sky_sampler, sky_cloud, offset, h * 1000.0);
  // The ground is lit by the whole deck around, its thinner parts too, not only
  // by the column above: without this it is several times darker than the drawn
  // clouds would light it. Thin and broken cloud is all but unaffected.
  let deck = sky_deck(cloud.y);
  let relief = relief_light(sky_reliefMap, sky_sampler, sky_relief, p);
  // Trees and terrain block the sun outright.
  var solid = relief.x;
  if (trees) { solid *= shadow_trees(sky_treeMap, sky_treeSampler, sky_trees, offset + sky_u.sunDir * lift); }
  let clearSun = sky_SUN_E * sky_u.light * sky_eclipse(offset) * sky_sunTransmittance(h, muS);
  let skyE = textureSampleLevel(sky_irradiance, sky_sampler, sky_sunTableUv(h, muS, vec2f(64.0, 16.0)), 0.0).rgb * relief.y
    * sky_u.light * sky_skylit(offset);
  // What clouds scatter on to the ground comes from the whole sky, like skylight.
  let scattered = clearSun * (max(muS, 0.0) * (deck - cloud.x) * relief.y);
  // Part of a flash comes by way of the cloud and air, from all round.
  let diffuse = skyE * deck + scattered + sky_GROUND * clearSun * (sky_AROUND * max(muS, 0.0)) + sky_flashLight(offset, up, 0.3, 0.3);
  return sky_Light(up, muS, clearSun, cloud.x * solid, solid, cloud.y, clearSun * (cloud.x * solid), skyE, diffuse,
    cloud.x * relief.x);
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

// Wetness, 0 to 1, and fresh snow, cm, on the ground at camera + offset. Vertex
// stages only.
fn sky_weather(offset: vec3f) -> vec2f {
  let base = frame.camUp * frame.camRadius;
  let p = base + offset;
  let radius = length(p);
  let height = frame.camAltitude + dot(offset, 2.0 * base + offset) / (radius + frame.camRadius);
  return precip_ground(p / radius, height);
}

// Water shows on everything but snow and ice, which only their brightness tells.
fn sky_soaked(albedo: vec3f, wet: f32) -> f32 {
  return wet * (1.0 - smoothstep(0.5, 0.65, dot(albedo, vec3f(0.3, 0.6, 0.1))));
}

// Porous ground soaks water up and turns darker and richer in colour; rock and
// paving, `porous` near 0, darken less.
fn sky_wetAlbedo(albedo: vec3f, wet: f32, porous: f32) -> vec3f {
  let w = sky_soaked(albedo, wet);
  let rich = max(mix(vec3f(dot(albedo, vec3f(0.3, 0.6, 0.1))), albedo, 1.0 + 0.25 * w * porous), vec3f(0.0));
  return rich * (1.0 - w * mix(0.2, 0.45, porous));
}

// Share of the ground under fresh snow: thin at 1 cm, whole at 5 cm, none on
// steep faces. `flatness` is the normal's cosine from the vertical; `patchy`, 0
// to 1, breaks up a thin cover where `resolved` says the patches can be seen.
fn sky_snowCover(cm: f32, flatness: f32, patchy: f32, resolved: f32) -> f32 {
  let amount = saturate(cm / 5.0) * smoothstep(0.55, 0.85, flatness);
  let edge = 0.1 + 0.8 * patchy;
  return mix(amount, smoothstep(edge - 0.25, edge + 0.05, amount), resolved);
}

// Leaves and bark, the same at every level of detail: darker when wet, with a
// share `gloss` of white, and under the share `snow` of fresh snow.
fn sky_foliage(albedo: vec3f, wet: f32, gloss: f32, snow: f32) -> vec3f {
  return mix(albedo * (1.0 - 0.2 * wet) + gloss * wet, sky_SNOW, snow);
}

// Sky radiance seen in a mirror at camera + offset, under the clouds there are.
fn sky_mirrored(dir: vec3f, light: sky_Light, offset: vec3f, sigma: f32) -> vec3f {
  let clear = sky_reflection(dir, light.up, light.muS, sigma) * sky_skylit(offset);
  let cover = sky_cloudCover(sky_cloudMap, sky_sampler, sky_cloud, offset, light.up, dir);
  return mix(clear, light.diffuse / sky_PI, cover) + sky_u.night * 0.06;
}

// shade_surface with only the share `open` of the sky in sight.
fn shade_occluded(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f, open: f32, lift: f32) -> vec3f {
  return shade_filmed(albedo, roughness, normal, offset, open, lift, 0.0);
}

// What the ground gives off under street lamps, whose light on it is `level`,
// 1 below a lamp. They come on as dusk falls on the windows of src/cities. The
// eye makes more of them the farther they are; afar.wgsl has the same rule for
// what is not close by.
fn shade_lamps(light: sky_Light, offset: vec3f, level: f32) -> vec3f {
  let day = dot(light.diffuse + light.sun * max(light.muS, 0.0), vec3f(0.3, 0.6, 0.1)) / 9.8;
  let on = 1.0 - smoothstep(0.004, 0.03, day);
  let away = length(offset);
  let more = clamp(pow(away / 1500.0, 0.55), 1.0, 20.0) * mix(0.35, 1.0, smoothstep(30.0, 500.0, away));
  return mix(vec3f(1.0, 0.5, 0.17), vec3f(1.0, 0.66, 0.35), sqrt(level)) * (0.3 * level * more * on);
}

// shade_occluded under a film of water that mirrors the sky: `film` 0 when dry,
// 1 for standing water.
fn shade_filmed(albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f, open: f32, lift: f32, film: f32) -> vec3f {
  return shade_lit(sky_lightLifted(offset, lift), albedo, roughness, normal, offset, open, film);
}

// shade_filmed in a light already looked up at `offset`.
fn shade_lit(light: sky_Light, albedo: vec3f, roughness: f32, normal: vec3f, offset: vec3f, open: f32, film: f32) -> vec3f {
  let n = normalize(normal);
  let l = sky_u.sunDir;
  let v = -normalize(offset);
  let nl = max(dot(n, l), 0.0);

  // Sky dome from above, sunlit ground from below.
  let facing = dot(n, light.up);
  let dome = light.diffuse * (0.65 + 0.35 * facing);
  let bounce = sky_GROUND * (light.sun * max(light.muS, 0.0) + light.diffuse) * (0.5 - 0.5 * facing);
  let ambient = (dome + bounce) * open + sky_u.night;

  // GGX with a dielectric F0; the sun's size bounds the lobe from below.
  let half = normalize(l + v);
  let a = max(roughness * roughness, 0.012);
  let nh = max(dot(n, half), 0.0);
  let nv = max(dot(n, v), 1e-3);
  let q = nh * nh * (a * a - 1.0) + 1.0;
  let D = a * a / (sky_PI * q * q);
  let V = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a), 1e-5);
  let F = 0.02 + 0.98 * pow(1.0 - max(dot(v, half), 0.0), 5.0);
  var diffuse = albedo / sky_PI * (light.sun * nl + ambient + sky_flashLight(offset, n, 0.0, 0.6));
  let glint = min(light.clearSun * (light.shadow * nl * D * V * F), vec3f(2000.0));
  if (film > 0.0) {
    // Roughness blurs away the mirror at grazing angles.
    let mirrored = 0.02 + (max(1.0 - roughness, 0.02) - 0.02) * pow(1.0 - nv, 5.0);
    let share = film * mirrored - 0.008;
    if (share > 0.0) {
      // Among trees the mirror shows them, dark, above all in its low rays.
      let mirror = reflect(-v, n);
      let seen = pow(open, 1.0 + 0.6 / max(dot(mirror, light.up), 0.1));
      diffuse = diffuse * (1.0 - share) + sky_mirrored(mirror, light, offset, roughness * roughness) * (share * seen);
    }
  }
  return diffuse + glint;
}
