// Ground with forest on it: the far shader, after the trees' own averages near.
// light.wgsl is prepended.

// Least metres towards the sun at which the cover map is read again, for the lit
// and shaded sides of crowns and their shadows.
const forest_RELIEF_REACH = 6.0;

// The step on the screen, in pixels, to the ground `reach` metres towards the
// sun; `dx` and `dy` are the screen derivatives of the position.
fn forest_sunPixels(dx: vec3f, dy: vec3f, up: vec3f, reach: f32) -> vec2f {
  let sun = frame.sunDir - up * dot(frame.sunDir, up);
  let xy = dot(dx, dy);
  let s = vec2f(dot(sun, dx), dot(sun, dy));
  let area = max(dot(dx, dx) * dot(dy, dy) - xy * xy, 1e-12);
  return vec2f(dot(dy, dy) * s.x - xy * s.y, dot(dx, dx) * s.y - xy * s.x)
    * (reach / (area * max(length(sun), 0.3)));
}

// The share of the way from the plain ground to the forest's average between
// the trees: at 1 the plain ground is not seen. `cover` and `sunward` as in
// forest_shade.
fn forest_toAverage(cover: f32, sunward: f32, offset: vec3f, range: f32) -> f32 {
  // Ground beside a crown stands in the forest too.
  let wooded = saturate(8.0 * max(cover, sunward));
  return smoothstep(0.0, 0.8, length(offset) / range) * wooded;
}

// `near` is the plain ground's radiance, `cover` the tile's crown tint and the
// share of ground under crowns, `sunward` that share a little towards the sun,
// `albedo` the bare ground's, `range` how far trees are drawn one by one,
// `weather` the wetness and cm of fresh snow, `lit` the light at `offset`,
// `toAverage` forest_toAverage().
fn forest_shade(near: vec3f, cover: vec4f, sunward: f32, albedo: vec3f, normal: vec3f, offset: vec3f,
    range: f32, weather: vec2f, lit: sky_Light, toAverage: f32) -> vec3f {
  let distance = length(offset);
  let around = max(cover.a, sunward);
  // The ground between the trees turns into its average, then the crowns appear
  // on it as the trees themselves thin out.
  if (toAverage <= 0.02) { return near; }
  let canopy = smoothstep(0.73, 1.0, distance / range);

  let n = normalize(normal);
  let v = -offset / distance;
  // Crown area per ground area in place of density, relative to the densest stand.
  let stand = min(around / forest_GEOMETRIC_SHARE, 1.0);
  // The tables hold the trees' shadows: the shadow map's are left out.
  var light = lit;
  light.sun = lit.clearSun * lit.beam;
  // A crown's sunward side has open ground beyond it, its far side more crown.
  let relief = max(1.0 + 0.9 * (cover.a - sunward), 0.35);
  let parts = forest_parts(stand * forest_MAX_DENSITY, cover.rgb, albedo, stand, vec3f(relief), n, v, frame.sunDir, light, weather);
  // Seen from above, the discs themselves; at a slant the crowns close up.
  let crowns = 1.0 - pow(max(1.0 - cover.a, 1e-4), 1.0 / max(dot(v, n), 0.3));
  return mix(mix(near, parts.ground, toAverage), parts.crown, crowns * canopy);
}
