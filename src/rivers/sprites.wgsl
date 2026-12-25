// What the binning pass (bin.wgsl) and the river shader share.

// A sprite of this frame.
struct Sprite {
  screen: vec2f,
  weight: f32,
  u: f32,
  // Camera-relative.
  position: vec3f,
  v: f32,
}

struct Params {
  // Sprite radius in pixels, cell size in pixels, cells per row, cells per id list.
  radius: f32,
  cell: f32,
  columns: u32,
  perCell: u32,
  // Tile side and mean square slope of each wave layer.
  tiles: vec2f,
  variance: vec2f,
  // Metres the ripples of still water have drifted.
  drift: f32,
  // Seconds the water has flowed, and the clock of the sprites' fades.
  clock: f32,
  now: f32,
  count: u32, // sprites
  // Camera position in surface axes: whole metres and the rest.
  eye: vec3i,
  focal: f32, // pixels
  eyeFraction: vec3f,
  width: f32,
  right: vec3f,
  height: f32,
  up: vec3f,
  forward: vec3f,
}
