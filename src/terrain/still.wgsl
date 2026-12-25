// Flat water, for terrain built without an ocean.

// The seabed is never seen through it.
const WATER_BED_DEPTH = 0.0;

fn water_displace(offset: vec3f, vertical: vec3f, depth: f32) -> vec3f {
  return vec3f(0.0);
}

fn water_shade(sea: vec3f, offset: vec3f, vertical: vec3f, depth: f32, bed: vec3f) -> vec3f {
  return shade_water(vertical, vertical, 0.001, 0.0, depth, offset);
}
