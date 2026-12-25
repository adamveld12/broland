// Where an instance stands and how large it is, shared by drawing and shadows.

struct Cell {
  origin: vec4f, // camera-relative; w: metres to which trees are drawn
  up: vec4f,
  normal: vec4f, // of the ground
}

@group(1) @binding(0) var<storage, read> cells: array<Cell>;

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
  let cell = cells[instance / CAPACITY];
  let base = cell.origin.xyz + place.xyz;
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
