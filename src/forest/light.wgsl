// The light of a forest seen from far away, after section 6 of Bruneton and
// Neyret 2012: a patch is split into sunlit ground, shaded ground and tree
// crowns, in shares measured on stands of our own trees by
// scripts/forest-tables.ts. Trees drawn one by one fade to these averages, so
// that they meet the far forest without a seam.

const forest_MAX_DENSITY = ${MAX_DENSITY};
// The share of the ground under the crowns of the densest stand.
const forest_GEOMETRIC_SHARE = ${GEOMETRIC_SHARE};

const forest_FLOOR = vec3f(0.022, 0.034, 0.014);

// Conifer and broadleaf: crown height over width, and the visible crowns' mean
// albedo over the species' tint.
const forest_ASPECT = vec2f(${CROWN_ASPECT});
const forest_ALBEDO = vec2f(${CROWN_ALBEDO});

@group(2) @binding(12) var forest_tables: texture_3d<f32>;

// The hotspot's depth and narrowness.
const tree_HOTSPOT = vec2f(0.35, 3.0);

/**
 * The sun a crown reflects towards the eye, per unit of its irradiance:
 * `v` towards the eye. Backlit leaves pass light on, warmer than they reflect it.
 */
fn tree_phase(v: vec3f, sunDir: vec3f) -> vec3f {
  let cosine = clamp(dot(v, sunDir), -1.0, 1.0);
  let hotspot = 1.0 - tree_HOTSPOT.x * (1.0 - exp(-tree_HOTSPOT.y * acos(cosine)));
  let behind = max(-cosine, 0.0);
  return 2.0 * hotspot + vec3f(2.2, 2.0, 0.7) * (behind * behind * behind * behind);
}

// Sunlight thrown back and forth between leaves and ground, per unit of albedo,
// for a sun `muS` high and a stand that is `cover` of the densest: warm and green.
fn canopy_glow(muS: f32, cover: f32) -> vec3f {
  return vec3f(0.13, 0.16, 0.055) * (max(muS, 0.0) * cover);
}

struct forest_Parts {
  ground: vec3f, // radiance of the ground visible between the trees
  crown: vec3f,  // radiance of the visible crowns
  seen: f32,     // share of the pixel that is ground
}

// A direction after the vertical scaling that turns crowns into spheres.
fn forest_squash(w: vec3f, up: vec3f, k: f32) -> vec3f {
  return normalize(w - up * (dot(w, up) * (1.0 - k)));
}

// The tables at a position in texels.
fn forest_table(at: vec3f) -> vec4f {
  return textureSampleLevel(forest_tables, sky_sampler, (at + 0.5) / vec3f(${TABLE_SIZE}), 0.0);
}

// `trees` per square metre, `tint` their crowns' albedo, `ground` the bare albedo,
// `cover` the stand's share of the densest forest, `shade` a variation of the
// leaf colour, `v` towards the eye, `weather` the wetness and cm of fresh snow.
fn forest_parts(trees: f32, tint: vec3f, ground: vec3f, cover: f32, shade: vec3f, n: vec3f, v: vec3f,
    l: vec3f, light: sky_Light, weather: vec2f) -> forest_Parts {
  let up = light.up;
  // Dark crowns are taken for conifers, which are taller and narrower.
  let conifer = 1.0 - smoothstep(0.045, 0.09, tint.g);
  let aspect = mix(forest_ASPECT.y, forest_ASPECT.x, conifer);
  // The tables hold level ground: angles are taken about the normal, in the
  // squashed space, where slopes and crown shapes drop out.
  let normal = normalize(n - up * (dot(n, up) * (1.0 - aspect)));
  let view = forest_squash(v, up, 1.0 / aspect);
  let sun = forest_squash(l, up, 1.0 / aspect);
  let cosines = vec2f(dot(view, normal), dot(sun, normal));
  let angles = acos(saturate(cosines)) * (f32(${ANGLES} - 1) / 1.57079633);
  let flatView = view - normal * cosines.x;
  let flatSun = sun - normal * cosines.y;
  let across = length(flatView) * length(flatSun);
  let turn = select(1.0, clamp(dot(flatView, flatSun) / across, -1.0, 1.0), across > 1e-5);
  // The azimuths are closer together near the sun.
  let azimuth = pow(max(acos(turn) / 3.14159265, 1e-6), 1.0 / 1.5) * f32(${AZIMUTHS} - 1);
  let lambda = trees * dot(normal, up) / max(dot(n, up), 0.3);
  let density = min(lambda / forest_MAX_DENSITY, 1.0) * f32(${DENSITIES} - 1);
  let lower = floor(density);
  let upper = min(lower + 1.0, f32(${DENSITIES} - 1));

  // Sunlit shares of the visible ground and of the visible crowns, conifer in xy.
  let lit = mix(
    forest_table(vec3f(angles, lower * f32(${AZIMUTHS}) + azimuth)),
    forest_table(vec3f(angles, upper * f32(${AZIMUTHS}) + azimuth)),
    density - lower);
  let sunlit = mix(lit.zw, lit.xy, conifer);
  // Share of ground seen, and of the sky seen from the visible crowns.
  let layer = f32(${DENSITIES} * ${AZIMUTHS});
  let shares = forest_table(vec3f(angles.x, density, layer));
  let open = mix(shares.zw, shares.xy, conifer);
  let dome = forest_table(vec3f(0.0, f32(${DENSITIES}) + density, layer));
  // Past the densest table, more trees hide the ground as more of the same.
  let seen = pow(max(open.x, 1e-3), max(lambda / forest_MAX_DENSITY, 1.0));

  // The forest floor follows the stand, not `trees`: a gap between crowns is not a meadow.
  let floorAlbedo = mix(ground, sky_wetAlbedo(forest_FLOOR, weather.x, 1.0), 0.8 * cover);
  let albedo = mix(floorAlbedo, sky_SNOW, sky_snowCover(weather.y, dot(n, up), 0.5, 0.0));
  let sunGround = light.sun * max(dot(n, l), 0.0);
  let skyGround = light.diffuse * (0.5 + 0.5 * dot(n, up)) + sky_u.night;
  // Never quite black under the trees: light also comes off leaves and trunks.
  let below = albedo / 3.14159265
    * (sunlit.x * sunGround + max(mix(dome.z, dome.x, conifer), 0.2) * skyGround);

  let glow = 3.14159265 * canopy_glow(light.muS, min(trees / forest_MAX_DENSITY, 1.0));
  // Of a crown seen from outside, fresh snow lies on less than half.
  let leaf = sky_foliage(mix(forest_ALBEDO.y, forest_ALBEDO.x, conifer) * tint * shade, weather.x, 0.015,
    0.45 * saturate(weather.y / 5.0));
  let crown = leaf / 3.14159265
    * (light.sun * tree_phase(v, l) * sunlit.y + (light.diffuse + sky_u.night + glow) * open.y);
  return forest_Parts(below, crown, seen);
}
