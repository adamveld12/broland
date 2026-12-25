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
  tint: vec4f,  // rgb: mean colour; w: 1 for a conifer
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

override CAPACITY: u32;
override THIN_NEAR: f32;
override THIN_MIN: f32;

struct Plant {
  base: vec3f, // camera-relative
  distance: f32,
  up: vec3f,
  east: vec3f,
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
  return Plant(base, distance, up, east, a, cross(a, up), grow, size, wide, tall);
}

fn species_of(look: vec4f) -> u32 {
  return u32(look.w * 255.0 + 0.5);
}

// How far the change of detail at distance `at` has gone, 0 to 1.
fn level_change(distance: f32, at: f32) -> f32 {
  return saturate((distance - 0.9 * at) / (0.2 * at));
}

// Splits the pixels of a plant between two levels of detail. Unrelated to the
// noise that dithers a view's opacity.
fn fade_noise(pixel: vec2f) -> f32 {
  let p = vec2u(pixel);
  var h = (p.x * 0x8da6b343u) ^ (p.y * 0xd8163841u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32(h >> 8u) / 16777216.0;
}

// Sunlight thrown back and forth between leaves and ground, per unit of albedo,
// for a sun `muS` high and a stand that is `cover` of the densest: warm and green.
fn canopy_glow(muS: f32, cover: f32) -> vec3f {
  return vec3f(0.13, 0.16, 0.055) * (max(muS, 0.0) * cover);
}

// Lighter plants are yellower.
fn tinted(color: vec3f, tint: f32) -> vec3f {
  return color * (1.0 + 0.6 * tint) * mix(vec3f(1.0), vec3f(1.4, 1.15, 0.85), max(tint, 0.0));
}
