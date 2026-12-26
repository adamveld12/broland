// Where an instance stands, how large it is and what it is, shared by culling,
// drawing and shadows.

struct Cell {
  // Origin in surface axes: whole metres and the rest.
  whole: vec3i,
  fraction: vec3f,
  up: vec4f,
  normal: vec4f, // of the ground
}

struct Cells {
  // Camera position, split as the origins are.
  eye: vec3i,
  range: f32, // metres to which trees are drawn
  eyeFraction: vec3f,
  list: array<Cell>,
}

struct Species {
  shape: vec4f, // centre of its sphere, radius, height of the top; view slot, -1 without views
  tint: vec4f,  // rgb: mean colour; w: how far it gives to the wind, 0 to 1
  size: vec4f,  // height, reach, distance of the middle detail, distance it ends at
}

// Matches library.ts.
struct Flora {
  species: array<Species, 192>,
  // Per view, shared by the species: its right axis and its direction towards the eye.
  basis: array<vec4f, view_COUNT * 2u>,
  // Per tree slot and view: how far the tree reaches right, up, left and down in
  // the view plane, in units of the radius.
  extents: array<vec4f, view_SLOTS * view_COUNT>,
}

@group(1) @binding(0) var<storage, read> cells: Cells;
@group(1) @binding(1) var<uniform> flora: Flora;

// Matches sway.ts.
struct Sway {
  wind: vec3f, // downwind, unit length, in surface axes
  lean: f32,   // share of a plant's most; 0 in a calm
  weights: vec3f,
  time: f32,   // real seconds, wrapped to one hour
  long: vec3f, // turns of the gust waves at the camera
  flutter: f32,
  short: vec3f,
}

@group(1) @binding(11) var<uniform> sway: Sway;

// Metres between gust fronts along each axis.
const sway_LONG = vec3f(67.0, 53.0, 41.0);
const sway_SHORT = vec3f(29.0, 23.0, 31.0);

override CAPACITY: u32;
override THIN_NEAR: f32;
override THIN_MIN: f32;

struct Plant {
  base: vec3f, // camera-relative
  distance: f32,
  up: vec3f,
  // Horizontal axes of the plant, turned by its yaw.
  a: vec3f,
  b: vec3f,
  // 0 when thinned away.
  grow: f32,
  size: f32,
  wide: f32,
  tall: f32,
}

fn plant_at(instance: u32, place: vec4f, look: vec4f) -> Plant {
  let cell = cells.list[instance / CAPACITY];
  // Whole metres apart first, which is exact.
  let origin = vec3f(cell.whole - cells.eye) + (cell.fraction - cells.eyeFraction);
  let base = origin + place.xyz;
  let distance = length(base);
  let keep = clamp(THIN_NEAR / distance, THIN_MIN, 1.0);
  let grow = saturate((keep * 1.25 - look.z) / (keep * 0.25));
  let up = cell.up.xyz;
  let east = normalize(cross(select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(up.z) < 0.9), up));
  let north = cross(up, east);
  let yaw = look.x * 6.28318531;
  let a = east * cos(yaw) + north * sin(yaw);
  // Thinned survivors spread out to keep the ground covered.
  let size = place.w * grow;
  let wide = size * min(inverseSqrt(keep), 2.3);
  let tall = size * min(pow(keep, -0.2), 1.3);
  return Plant(base, distance, up, a, cross(a, up), grow, size, wide, tall);
}

// Downwind along the ground of a plant.
fn sway_downwind(up: vec3f) -> vec3f {
  let d = sway.wind - up * dot(sway.wind, up);
  return d / max(length(d), 1e-3);
}

// The mean bend at the top of a plant, radians: less for tall ones.
fn sway_angle(species: Species, size: f32) -> f32 {
  return 0.6 * inverseSqrt(max(species.size.x * size, 0.36)) * species.tint.w * sway.lean;
}

// `v` turned from `up` towards `toward`: a rotation, so that nothing stretches.
fn sway_rotate(v: vec3f, up: vec3f, toward: vec3f, angle: f32) -> vec3f {
  let x = dot(v, toward);
  let y = dot(v, up);
  let c = cos(angle);
  let s = sin(angle);
  return v + toward * (x * c + y * s - x) + up * (y * c - x * s - y);
}

// Radians of a swing with a whole number of turns in the hour.
fn sway_turns(period: f32) -> f32 {
  return 6.28318531 * fract(sway.time * round(3600.0 / period) / 3600.0);
}

// Metres that `cm` of fresh snow hide of a low plant's foot.
fn snow_depth(cm: f32) -> f32 {
  return min(0.01 * cm, 0.4);
}

// A vertex of a near plant, `offset` from its root: `height` is its share of the
// plant's and `loose` how freely it flutters. `spot` and `yaw` tell plants apart.
fn sway_vertex(plant: Plant, species: Species, spot: vec3f, yaw: f32, offset: vec3f, local: vec3f, height: f32, loose: f32) -> vec3f {
  if (sway.lean <= 0.0) { return offset; }
  // Farther trees are sprites, which only lean.
  let fade = 1.0 - smoothstep(40.0, 90.0, plant.distance);
  let phase = yaw * 6.28318531 + dot(spot, vec3f(0.23, 0.19, 0.21));
  // Gust fronts that travel with the wind.
  let waves = sin(6.28318531 * (sway.long + plant.base / sway_LONG)) + 0.6 * sin(6.28318531 * (sway.short + plant.base / sway_SHORT));
  let gust = dot(waves, sway.weights) / 1.6;
  let period = clamp(0.5 + sqrt(species.size.x * plant.size), 0.9, 5.0);
  let swing = sin(sway_turns(period) + phase);
  let angle = sway_angle(species, plant.size) * (1.0 + fade * (0.6 * gust + 0.35 * swing));
  let up = plant.up;
  let downwind = sway_downwind(up);
  let bent = sway_rotate(offset, up, downwind, angle * saturate(height));
  let shake = 0.035 * fade * sway.flutter * species.tint.w * loose * loose * sin(sway_turns(0.3) + phase + dot(local, vec3f(3.0, 2.0, 4.0)));
  return bent + (0.6 * up + cross(up, downwind)) * shake;
}

// The axes of a sprite, tilted to match the lean of the mesh at its crown.
fn sway_tilt(plant: Plant, species: Species) -> mat3x3f {
  let up = plant.up;
  let downwind = sway_downwind(up);
  let angle = 0.65 * sway_angle(species, plant.size);
  return mat3x3f(sway_rotate(plant.a, up, downwind, angle), sway_rotate(up, up, downwind, angle), sway_rotate(plant.b, up, downwind, angle));
}

fn species_of(look: vec4f) -> u32 {
  return u32(look.w * 255.0 + 0.5);
}

// How far the change of detail at distance `at` has gone, 0 to 1.
fn level_change(distance: f32, at: f32) -> f32 {
  return saturate((distance - 0.9 * at) / (0.2 * at));
}

// Splits the samples of a pixel between two levels of detail. Unrelated to the
// noise that dithers a view's opacity.
fn fade_noise(pixel: vec2f) -> f32 {
  let p = vec2u(pixel);
  var h = (p.x * 0x8da6b343u) ^ (p.y * 0xd8163841u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32(h >> 8u) / 16777216.0;
}

// The samples below the share `at` of the change of detail: the level coming in
// takes these and the one going out the rest, with the same noise.
fn fade_mask(pixel: vec2f, at: f32) -> u32 {
  return (1u << u32(clamp(ceil(at * 4.0 - fade_noise(pixel)), 0.0, 4.0))) - 1u;
}

// The samples that stand for `share` of a pixel. Noise decides only between two
// steps of a quarter, so the mean is the share. Which samples they are turns with
// `shift` and the pixel, so that layers behind each other do not all take the same.
fn coverage_mask(pixel: vec2f, shift: f32, share: f32) -> u32 {
  let p = floor(pixel);
  let noise = fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
  let count = u32(clamp(share * 4.0 + fract(noise + shift), 0.0, 4.0));
  let turn = u32(fract(shift * 17.0 + dot(p, vec2f(0.7548777, 0.5698403))) * 4.0);
  let bits = (1u << count) - 1u;
  return ((bits << turn) | (bits >> (4u - turn))) & 15u;
}

// The share of a pixel that a crown fills whose views have the opacity `alpha`.
// Above the thin rim it counts as closed: it reads as one tree, and what stands
// behind it is not shaded in vain.
fn crown_share(alpha: f32) -> f32 {
  return saturate((alpha - 0.1) / 0.55);
}

// The share of a pixel inside the outline where `alpha` is `cut`. Takes
// derivatives, so it is called in uniform control flow.
fn cutout_share(alpha: f32, cut: f32) -> f32 {
  return saturate((alpha - cut) / max(fwidth(alpha), 1e-4) + 0.5);
}

struct Sampled {
  @location(0) color: vec4f,
  @builtin(sample_mask) mask: u32,
}

// Lighter plants are yellower.
fn tinted(color: vec3f, tint: f32) -> vec3f {
  return color * (1.0 + 0.6 * tint) * mix(vec3f(1.0), vec3f(1.4, 1.15, 0.85), max(tint, 0.0));
}
