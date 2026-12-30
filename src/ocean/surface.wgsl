// The Ocean class prepends ocean_N, ocean_TRAINS, ocean_MAP, ocean_HULLS and ocean_LEAST_ROUGHNESS.
// Contract: see OceanSurface in contracts.ts. Wave displacement, slopes and slope
// variance follow ocean.glsl of Bruneton, Neyret and Holzschuch 2010 (see LICENSE).

struct ocean_Params {
  // xyz: pattern x axis (the wind) in surface axes, w: 0 when no wave is resolved
  e1: vec4f,
  // xyz: pattern y axis, w: time of the shore wash
  e2: vec4f,
  // xy: pattern coordinate under the camera in grids, z: grid side, w: share of slope variance
  grid: array<vec4f, 4>,
  // x: height bound, y: seconds since the last simulation
  more: vec4f,
  // y: significant wave height, z: longest peak wavelength, w: slope variance over the table's
  sea: vec4f,
  // zw: direction of the wind sea in the pattern
  wind: vec4f,
  swell: array<vec4f, ocean_TRAINS>,
  // x: breaking threshold, y: wind that a fully grown sea would break as much under, z: spread of
  // grid 2's folding, w: of grid 1's
  foam: vec4f,
  // xy: foam's drift in sides of grid 1, z: share of the foam kept, w: lift of the mean height
  drift: vec4f,
  // xyz: camera in surface axes over the planet's radius
  eye: vec4f,
}

@group(3) @binding(0) var<uniform> ocean_params: ocean_Params;
// Layers as written by simulate.wgsl and foam.wgsl.
@group(3) @binding(1) var ocean_waves: texture_2d_array<f32>;
// xy: filtered slope variance along and across the wind
@group(3) @binding(2) var ocean_slopeVariance: texture_3d<f32>;
@group(3) @binding(3) var ocean_repeat: sampler;
@group(3) @binding(4) var ocean_clamp: sampler;
// The smooth wind at 10 m, baked by windmap.wgsl.
@group(3) @binding(5) var<storage, read> ocean_windMap: array<vec4f>;

// Set in the pipelines that draw the sea, lakes and rivers while there are hulls in the water
// (wake.ts). Without it nothing below about hulls runs, and simulators never feel a wake.
override ocean_WAKE: bool = false;

struct ocean_Hull {
  // xyz: the middle of the waterline from the camera, w: length
  at: vec4f,
  // xyz: towards the bow, w: half the beam
  forward: vec4f,
  // xyz: towards the deck, w: height under the stern down to which the sea is cut out
  up: vec4f,
  // x: top of the cut above the waterline, y: its bottom, further forward
  extent: vec4f,
  // Half-widths as shares of half the beam, stern to bow.
  shape: array<vec4f, 2>,
}

struct ocean_Wake {
  // xyz: middle of the window from the camera, w: hulls
  centre: vec4f,
  // xyz: the window's axes, w of the first: one over its side, of the second: the height
  // above the sea of the water it shows
  east: vec4f,
  north: vec4f,
  hulls: array<ocean_Hull, ocean_HULLS>,
}

// As drawn by wake.wgsl.
@group(3) @binding(6) var ocean_wakeMap: texture_2d<f32>;
@group(3) @binding(7) var<uniform> ocean_wake: ocean_Wake;

// Where a point of water this high above the sea lies in the wake's window, and the share of
// the wake that is kept there: none beyond its edges, or in water at another height.
fn ocean_wakeAt(offset: vec3f, level: f32) -> vec3f {
  let q = offset - ocean_wake.centre.xyz;
  let uv = vec2f(0.5) + vec2f(dot(q, ocean_wake.east.xyz), -dot(q, ocean_wake.north.xyz)) * ocean_wake.east.w;
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  let same = 1.0 - smoothstep(8.0, 12.0, abs(level - ocean_wake.north.w));
  return vec3f(uv, smoothstep(0.0, 0.06, edge) * same);
}

// The window's texel at `at`, over a pixel whose offset changes by dx and dy.
fn ocean_wakeTexel(at: vec3f, dx: vec3f, dy: vec3f) -> vec4f {
  let per = ocean_wake.east.w;
  return textureSampleGrad(ocean_wakeMap, ocean_repeat, at.xy,
    vec2f(dot(dx, ocean_wake.east.xyz), -dot(dx, ocean_wake.north.xyz)) * per,
    vec2f(dot(dy, ocean_wake.east.xyz), -dot(dy, ocean_wake.north.xyz)) * per);
}

// Waves made by a hull are lost among high ones.
fn ocean_calm() -> f32 {
  let h = ocean_params.sea.y / 2.5;
  return 1.0 / (1.0 + h * h);
}

// And they shrink towards the shore as the sea's own do, a few metres being their typical length.
fn ocean_wakeShore(depth: f32) -> f32 {
  return tanh(clamp(ocean_TAU * depth / 6.0, 0.0, 10.0));
}

// How much steeper a wake is lit than it is: the eye from high above sees almost none of a
// slope on water, which reflects the same at all steep angles.
const ocean_WAKE_CONTRAST = 1.5;

// Water is not inside a hull.
fn ocean_inHull(offset: vec3f) -> bool {
  for (var i = 0; i < i32(ocean_wake.centre.w); i++) {
    let hull = ocean_wake.hulls[i];
    let q = offset - hull.at.xyz;
    let u = dot(q, hull.forward.xyz) / hull.at.w + 0.5;
    if (u < 0.0 || u > 1.0) { continue; }
    let height = dot(q, hull.up.xyz);
    if (height > hull.extent.x || height < mix(hull.up.w, hull.extent.y, smoothstep(0.03, 0.17, u))) { continue; }
    let t = u * 7.0;
    let k = min(u32(t), 6u);
    // A hull narrows towards its bottom, or water beside it would be cut away too.
    let under = min(height, 0.0) / hull.extent.y;
    // And it is narrower at the water than at the deck.
    let flare = mix(0.92, 1.0, saturate(height / (0.5 * hull.forward.w)));
    let share = mix(hull.shape[k / 4u][k % 4u], hull.shape[(k + 1u) / 4u][(k + 1u) % 4u], t - f32(k))
      * flare * (1.0 - under * under);
    if (abs(dot(q, cross(hull.forward.xyz, hull.up.xyz))) < share * hull.forward.w) { return true; }
  }
  return false;
}

const ocean_TAU = 6.283185307;
// Typical wavelength in each grid, for shallow water; the sea's peak stands in for the first.
const ocean_WAVELENGTH = array<f32, 4>(60.0, 20.0, 1.0, 0.15);

struct ocean_Basis {
  x: vec3f,
  y: vec3f,
}

fn ocean_basis(vertical: vec3f) -> ocean_Basis {
  let a = ocean_params.e1.xyz - vertical * dot(ocean_params.e1.xyz, vertical);
  let x = a * inverseSqrt(max(dot(a, a), 1e-6));
  return ocean_Basis(x, cross(vertical, x));
}

fn ocean_plane(v: vec3f) -> vec2f {
  return vec2f(dot(v, ocean_params.e1.xyz), dot(v, ocean_params.e2.xyz));
}

fn ocean_uv(offset: vec3f, grid: i32) -> vec2f {
  let g = ocean_params.grid[grid];
  return g.xy + ocean_plane(offset) / g.z;
}

// Wave height kept at this depth: nothing at the shoreline, and the longest waves in full only in
// deep water, since shallow bays are sheltered from them.
fn ocean_shallow(grid: i32, depth: f32) -> f32 {
  let open = smoothstep(1.0, 45.0, depth);
  var shelter = 1.0;
  if (grid == 0) { shelter = mix(0.2, 1.0, open); }
  if (grid == 1) { shelter = mix(0.55, 1.0, open); }
  var wavelength = ocean_WAVELENGTH[grid];
  if (grid == 0) { wavelength = ocean_params.sea.z; }
  if (grid < 2) {
    // Waves break before they are much higher than 0.6 of the depth.
    let room = max(0.6 * depth / max(ocean_params.sea.y, 0.1), 0.0);
    shelter *= room / sqrt(sqrt(1.0 + room * room * room * room));
  }
  // Metal's tanh gives NaN for large arguments, and deep water is thousands of wavelengths.
  return shelter * tanh(clamp(ocean_TAU * depth / wavelength, 0.0, 10.0));
}

// Wave height kept in grid `grid`. A lake's waves are a few metres long, so that only its edge
// is shallow to them; the sea's shelter and longer waves are not theirs.
fn ocean_kept(grid: i32, depth: f32, lake: bool) -> f32 {
  if (lake) { return tanh(clamp(ocean_TAU * depth / 4.0, 0.0, 10.0)); }
  return ocean_shallow(grid, depth);
}

// Displacement along the pattern's axes and upwards, for points `spacing` metres apart. A lake
// has no first grid, which holds the swell and all waves over about 43 m.
fn ocean_sum(offset: vec3f, spacing: f32, depth: f32, lake: bool) -> vec3f {
  let top = log2(f32(ocean_N));
  var d = vec3f(0.0);
  for (var g = i32(lake); g < 4; g++) {
    // The reference samples with gradients twice the vertex spacing. The last mip is the mean, zero.
    let lod = max(log2(2.0 * spacing * f32(ocean_N) / ocean_params.grid[g].z), 0.0);
    let weight = ocean_kept(g, depth, lake) * ocean_params.e1.w;
    if (lod >= top || weight <= 0.0) { continue; }
    let uv = ocean_uv(offset, g);
    let height = textureSampleLevel(ocean_waves, ocean_repeat, uv, 0, lod)[g];
    let chop = textureSampleLevel(ocean_waves, ocean_repeat, uv, 3 + g / 2, lod);
    // Chop gathers water into the crests, which lowers the mean over the ground.
    let lift = select(0.0, ocean_params.drift.w, g == 0);
    d += weight * vec3f(select(chop.xy, chop.zw, g % 2 == 1), height + lift);
  }
  return d;
}

// Metres between the points whose waves are told apart on a lake, at this distance.
fn ocean_lakeSpacing(distance: f32) -> f32 {
  return max(0.25, distance * 0.01);
}

// The movement of a point of a lake at `offset` on its level, both as drawn and for what
// floats on it. It dies out before the distance from which a lake is drawn flat.
fn ocean_lake(offset: vec3f, vertical: vec3f, depth: f32) -> vec3f {
  let distance = length(offset);
  let d = ocean_sum(offset, ocean_lakeSpacing(distance), depth, true)
    * (1.0 - smoothstep(0.65 * ocean_LAKE_RANGE, ocean_LAKE_RANGE, distance));
  let basis = ocean_basis(vertical);
  return basis.x * d.x + basis.y * d.y + vertical * d.z;
}

// Height of the waves of hulls and splashes at a point `level` above the sea, for points
// `spacing` metres apart.
fn ocean_wakeRise(offset: vec3f, level: f32, spacing: f32) -> f32 {
  let at = ocean_wakeAt(offset, level);
  // Two texels of the window between vertices, as for the grids.
  let lod = max(log2(2.0 * spacing * ocean_wake.east.w * f32(textureDimensions(ocean_wakeMap).x)), 0.0);
  return textureSampleLevel(ocean_wakeMap, ocean_clamp, at.xy, lod).r * at.z;
}

fn ocean_displace(offset: vec3f, vertical: vec3f, distance: f32, depth: f32) -> vec3f {
  // The spacing of the terrain's vertices; it must depend on the arguments only.
  let spacing = max(0.75, distance * 0.01);
  let d = ocean_sum(offset, spacing, depth, false);
  let basis = ocean_basis(vertical);
  let bound = ocean_params.more.x;
  var height = clamp(d.z, -bound, bound);
  if (ocean_WAKE) { height += ocean_wakeRise(offset, 0.0, spacing) * ocean_calm() * ocean_wakeShore(depth); }
  return basis.x * d.x + basis.y * d.y + vertical * height;
}

struct ocean_Surface {
  normal: vec3f,
  wind: vec3f,
  variance: vec2f,
  foam: f32,
}

fn ocean_hash(cell: vec2i) -> f32 {
  let n = bitcast<vec2u>(cell) * vec2u(0x8da6b343u, 0xd8163841u);
  var h = (n.x ^ n.y) * 0x2c1b3c6du;
  h ^= h >> 15u;
  h *= 0x297a2d39u;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise that repeats every `period` cells, so that it wraps with its grid.
fn ocean_noise(p: vec2f, period: vec2i) -> f32 {
  let low = floor(p);
  let t = p - low;
  let u = t * t * (3.0 - 2.0 * t);
  let a = ((vec2i(low) % period) + period) % period;
  let b = (a + 1) % period;
  return mix(mix(ocean_hash(a), ocean_hash(vec2i(b.x, a.y)), u.x), mix(ocean_hash(vec2i(a.x, b.y)), ocean_hash(b), u.x), u.y);
}

// Foam on water at `uv` of the second grid, of which `left` is the share that is left, seen with
// pixels of `footprint` metres. x: share drawn white, y: the noise that tears it, 0.5 where unseen.
fn ocean_torn(uv: vec2f, left: f32, start: f32, footprint: f32, ragged: bool) -> vec2f {
  let fine = 1.0 - smoothstep(1.0, 8.0, footprint);
  var drawn = start;
  var tear = 0.5;
  var bubbles = 1.0;
  // The noise is worth its cost only where there is foam to tear.
  if (fine > 0.0 && ragged) {
    let w = fract(uv);
    let small = ocean_noise(w * 1024.0, vec2i(1024));
    let n = 0.6 * ocean_noise(w * 256.0, vec2i(256)) + 0.4 * small;
    // A net of bubbles with dark water in its holes, down to a hand's breadth,
    // closed where the foam is fresh.
    let net = 1.0 - abs(2.0 * small - 1.0);
    let mesh = 1.0 - abs(2.0 * ocean_noise(w * 4096.0 + 3.0 * small, vec2i(4096)) - 1.0);
    let lace = 1.7 * smoothstep(0.35, 0.95, 0.5 * net + 0.5 * mesh);
    bubbles = mix(1.0, lace, (1.0 - smoothstep(0.05, 0.4, footprint)) * mix(0.95, 0.5, smoothstep(0.5, 1.0, left)));
    // Close to evenly spread, so that foam eaten away by it keeps its share on average.
    tear = smoothstep(0.2, 0.8, n);
    // Thick where fresh, holes and then shreds as it fades.
    drawn = mix(drawn, saturate((1.3 * drawn - 0.15 - tear) / 0.3 + 0.5), fine);
  }
  return vec2f(min(0.9 * drawn * bubbles, 0.95), tear);
}

// Torn lace in [0, 1], longer across the wind than along it. The integer axes (3, 2) lie along the
// wind and keep the noise periodic in `uv`.
fn ocean_lace(uv: vec2f) -> f32 {
  let w = fract(uv);
  let q = vec2f(3.0 * w.x + 2.0 * w.y, 3.0 * w.y - 2.0 * w.x);
  let broad = ocean_noise(q * vec2f(64.0, 24.0), vec2i(64, 24));
  let fine = ocean_noise(q * vec2f(192.0, 96.0) + 2.0 * broad, vec2i(192, 96));
  let ridge = 1.0 - abs(2.0 * fine - 1.0);
  return smoothstep(0.45, 1.05, 0.55 * ridge + 0.65 * broad);
}

// Metres a second of the smooth wind at unit direction d.
fn ocean_windAt(d: vec3f) -> vec3f {
  let a = abs(d);
  var axis = 0u;
  if (a.y > a.x && a.y >= a.z) { axis = 1u; }
  if (a.z > a.x && a.z > a.y) { axis = 2u; }
  let major = d[axis];
  let face = axis * 2u + select(0u, 1u, major < 0.0);
  let uv = vec2f(d[(axis + 1u) % 3u], d[(axis + 2u) % 3u]) / abs(major);
  let p = (uv * 0.5 + 0.5) * f32(ocean_MAP - 1);
  let low = min(vec2u(p), vec2u(ocean_MAP - 2));
  let t = p - vec2f(low);
  let i = (face * ocean_MAP + low.y) * ocean_MAP + low.x;
  return mix(mix(ocean_windMap[i].xyz, ocean_windMap[i + 1u].xyz, t.x),
    mix(ocean_windMap[i + ocean_MAP].xyz, ocean_windMap[i + ocean_MAP + 1u].xyz, t.x), t.y);
}

// Whole slope variance of a sea under a wind of u m/s, by the spectrum of spectrum.ts.
fn ocean_roughness(u: f32) -> f32 {
  let by5 = array<f32, 5>(0.004, 0.032, 0.061, 0.084, 0.100);
  let x = clamp(u / 5.0, 0.0, 4.0);
  let i = min(u32(x), 3u);
  return mix(by5[i], by5[i + 1u], x - f32(i));
}

// Share of the sea under whitecaps (Monahan and O'Muircheartaigh 1980), none in light wind.
// Storms were measured to level off at about a tenth.
fn ocean_coverage(u: f32) -> f32 {
  return 3.84e-6 * pow(clamp(u, 0.0, 20.0), 3.41) * smoothstep(3.5, 5.5, u);
}

// Thin, broken and wavering lines of old foam along the wind, 1 on average. Integer
// axes keep the noise periodic in the first grid's coordinate.
fn ocean_streaks(uv: vec2f) -> f32 {
  let k = round(8.0 * ocean_params.wind.zw);
  let w = fract(uv);
  let q = vec2f(k.x * w.x + k.y * w.y, k.x * w.y - k.y * w.x);
  let waver = 1.5 * ocean_noise(q * vec2f(28.0), vec2i(28));
  let line = ocean_noise(q * vec2f(28.0, 448.0) + vec2f(0.0, waver), vec2i(28, 448));
  let gap = ocean_noise(q * vec2f(56.0, 112.0), vec2i(56, 112));
  return smoothstep(0.74, 0.92, line) * smoothstep(0.25, 0.85, gap) * 34.0;
}

// The share of a pixel that is white on water churned by a hull, `left` of it being foam.
fn ocean_churned(offset: vec3f, left: f32, footprint: f32) -> f32 {
  if (left <= 0.005) { return 0.0; }
  // Torn and laced as the whitecaps are, and never quite closed, so that the waves show in it.
  let uv = ocean_uv(offset, 1) - ocean_params.drift.xy;
  let patchy = 0.7 * left + 0.3 * left * ocean_noise(fract(uv) * 700.0, vec2i(700));
  return ocean_torn(uv, patchy, patchy, footprint, true).x;
}

// The water's surface over a pixel, of the sea or of a lake. A lake's wake is drawn by
// rivers.wgsl, and it has no wash, which is made for beaches.
fn ocean_water(offset: vec3f, vertical: vec3f, dx: vec3f, dy: vec3f, depth: f32, lake: bool) -> ocean_Surface {
  let ux = ocean_plane(dx);
  let uy = ocean_plane(dy);

  // The camera's own sea near by, the wind of each place further out.
  let blown = ocean_windAt(normalize(ocean_params.eye.xyz + offset / body_RADIUS));
  let flow = blown - vertical * dot(blown, vertical);
  let speed = length(flow);
  let near = ocean_params.e1.w * (1.0 - smoothstep(5000.0, 60000.0, length(offset)));
  var axis = flow / max(speed, 1e-4);
  let own = ocean_params.e1.xyz * ocean_params.wind.z + ocean_params.e2.xyz * ocean_params.wind.w;
  // Slopes spread alike both ways along an axis.
  axis = mix(axis, own * select(-1.0, 1.0, dot(own, axis) >= 0.0), near);
  axis -= vertical * dot(axis, vertical);
  axis = normalize(axis + 1e-4 * ocean_basis(vertical).x);
  let across = cross(vertical, axis);

  var slope = vec2f(0.0);
  // Slopes of the two finest grids, which tear the shore wash.
  var grain = 0.0;
  // Share of the slope variance that the depth leaves.
  var kept = 0.0;
  for (var g = i32(lake); g < 4; g++) {
    let grid = ocean_params.grid[g];
    let shallow = ocean_kept(g, depth, lake);
    kept += grid.w * shallow * shallow;
    if (ocean_params.e1.w > 0.0) {
      let texel = textureSampleGrad(ocean_waves, ocean_repeat, ocean_uv(offset, g), 1 + g / 2, ux / grid.z, uy / grid.z);
      let s = shallow * select(texel.xy, texel.zw, g % 2 == 1);
      slope += s;
      if (g >= 2) { grain += s.x; }
    }
  }

  // The chop squeezes the slopes into the crests and stretches them in the troughs.
  var fold0 = vec3f(0.0);
  if (ocean_params.e1.w > 0.0) {
    let g0 = ocean_params.grid[0];
    let g1 = ocean_params.grid[1];
    if (!lake) { fold0 = textureSampleGrad(ocean_waves, ocean_repeat, ocean_uv(offset, 0), 6, ux / g0.z, uy / g0.z).xyz; }
    let fold1 = textureSampleGrad(ocean_waves, ocean_repeat, ocean_uv(offset, 1), 5, ux / g1.z, uy / g1.z).xyz;
    let fold = ocean_shallow(0, depth) * fold0 + ocean_kept(1, depth, lake) * fold1;
    let j = vec3f(1.0 + fold.x, 1.0 + fold.y, fold.z);
    slope = vec2f(j.y * slope.x - j.z * slope.y, j.x * slope.y - j.z * slope.x) / max(j.x * j.y - j.z * j.z, 0.35);
  }

  // The pixel's footprint along and across the wind.
  let sx = vec2f(dot(dx, axis), dot(dy, axis));
  let sy = vec2f(dot(dx, across), dot(dy, across));
  let a = dot(sx, sx);
  let b = dot(sx, sy);
  let c = dot(sy, sy);
  let at = vec3f(pow(a / 10.0, 0.25), 0.5 + 0.5 * b * inverseSqrt(max(a * c, 1e-20)), pow(c / 10.0, 0.25));
  // The table is for 5 m/s, scaled to the whole variance of each sea.
  let far_scale = max(ocean_roughness(speed), ocean_LEAST_ROUGHNESS) / ocean_roughness(5.0);
  let scale = mix(far_scale, kept * ocean_params.sea.w, near);
  // The table stops at pixels of a few metres, where the longest waves still count as drawn: far
  // beyond that, its last entry is brought up to the whole variance.
  let footprint = sqrt(length(cross(dx, dy)));
  var whole = 1.0;
  if (footprint > 3.0) {
    let last = textureSampleLevel(ocean_slopeVariance, ocean_clamp, vec3f(1.0, 0.5, 1.0), 0.0).xy;
    whole = mix(1.0, ocean_roughness(5.0) / max(last.x + last.y, 1e-4), smoothstep(3.0, 100.0, footprint));
  }
  var variance = max(scale * whole * textureSampleLevel(ocean_slopeVariance, ocean_clamp, at, 0.0).xy, vec2f(2e-5));

  var churned = 0.0;
  // Height of the wake here, on which the shore's wash rides.
  var lift = 0.0;
  if (ocean_WAKE && !lake) {
    let at = ocean_wakeAt(offset, 0.0);
    let shore = at.z * ocean_wakeShore(depth);
    let wake = ocean_wakeTexel(at, dx, dy);
    let gradient = ocean_wake.east.xyz * wake.g + ocean_wake.north.xyz * wake.b;
    slope += ocean_plane(gradient) * ocean_calm() * shore * ocean_WAKE_CONTRAST;
    lift = wake.r * at.z * ocean_calm();
    let left = wake.a * shore * (0.35 + 0.65 * ocean_calm());
    // Churned water has lost its ripples, which leaves a smooth patch after the foam has gone.
    // Among high waves the patch would show as a flat grey band.
    variance *= 1.0 - 0.6 * saturate(2.5 * left) * ocean_calm();
    churned = ocean_churned(offset, left, sqrt(length(cross(dx, dy))));
  }

  // Whitecaps: the drawn ones, and their mean where they are smaller than a pixel.
  let coverage = ocean_coverage(mix(speed, ocean_params.foam.y, near));
  let beyond = max(1.0 - ocean_params.e1.w, smoothstep(1.5, 12.0, footprint));
  var caps = coverage;
  if (beyond < 1.0 && coverage > 0.0) {
    let side = ocean_params.grid[1].z;
    let uv = ocean_uv(offset, 1) - ocean_params.drift.xy;
    let left = textureSampleGrad(ocean_waves, ocean_repeat, uv, 5, ux / side, uy / side).a;
    // More break on the crests of the long waves, which also hides that the second grid repeats.
    let crest = max(1.0 - 0.8 * (fold0.x + fold0.y) / max(ocean_params.foam.w, 1e-3), 0.0);
    let old = 0.25 * smoothstep(11.0, 16.0, ocean_params.foam.y);
    let fine = 1.0 - smoothstep(1.0, 8.0, footprint);
    let start = min(left * crest, 1.0);
    let torn = ocean_torn(uv, left, start, footprint, start > 0.01 || old > 0.0);
    var drawn = torn.x;
    let tear = torn.y;
    if (old > 0.0) {
      var lines = 1.0;
      if (footprint < 6.0) {
        lines = mix(ocean_streaks(ocean_uv(offset, 0) - ocean_params.drift.xy / 14.0), 1.0, smoothstep(1.0, 6.0, footprint));
      }
      drawn = mix(drawn, min(coverage * lines, 0.4) * mix(1.0, 2.0 * tear, fine), old);
    }
    caps = mix(drawn, coverage, beyond);
  }
  var foam = 0.0;
  if (depth < 1.2 && !lake) {
    // The wash runs up and draws back, out of step along the shore.
    let uv = ocean_uv(offset, 1);
    let phase = ocean_TAU * (fract(ocean_params.e2.w * 0.17) + ocean_noise(fract(uv) * 30.0, vec2i(30)));
    let reach = 0.45 + 0.3 * sin(phase);
    let detail = 1.0 - smoothstep(0.2, 1.2, sqrt(length(cross(dx, dy))));
    let torn = mix(0.55, ocean_lace(uv * 8.0) * 1.8 + 3.0 * grain, detail);
    // A wake's crests carry the wash further up the beach, and its troughs draw it back.
    let run = depth - 1.5 * lift;
    let front = smoothstep(reach - 0.25, reach, run) * (1.0 - smoothstep(reach, reach + 0.12, run));
    let behind = 0.3 * (1.0 - smoothstep(0.0, reach, run));
    foam = clamp(max(front + behind, 0.0) * max(torn, 0.0), 0.0, 1.0);
  }
  // No whitecaps in the shallows, which on a lake are only its edge.
  let open = select(smoothstep(4.0, 30.0, depth), smoothstep(0.3, 2.0, depth), lake);
  foam = max(max(foam, churned), caps * open);

  let basis = ocean_basis(vertical);
  let normal = normalize(vertical - basis.x * slope.x - basis.y * slope.y);
  return ocean_Surface(normal, axis, variance, foam);
}

fn ocean_surface(offset: vec3f, vertical: vec3f, dx: vec3f, dy: vec3f, depth: f32) -> ocean_Surface {
  return ocean_water(offset, vertical, dx, dy, depth, false);
}
