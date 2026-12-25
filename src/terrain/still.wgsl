// Flat water, for terrain built without an ocean.

// The seabed is never seen through it.
const WATER_BED_DEPTH = 0.0;

fn water_displace(offset: vec3f, vertical: vec3f, depth: f32) -> vec3f {
  return vec3f(0.0);
}

fn water_shade(sea: vec3f, dx: vec3f, dy: vec3f, offset: vec3f, vertical: vec3f, depth: f32, bed: vec3f) -> vec3f {
  let wind = normalize(cross(vertical, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(vertical.x) > 0.9)));
  return shade_water(vertical, vertical, wind, vec2f(0.0005), 0.0, depth, offset);
}
