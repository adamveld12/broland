// Water drawn with an OceanSurface; its wgsl and Sky's shade_water() are prepended.

// Light lost per metre of water, down and back.
const water_EXTINCTION = vec3f(0.45, 0.09, 0.06);
// Below this not even blue light returns from the bed.
const WATER_BED_DEPTH = 80.0;

fn water_displace(offset: vec3f, vertical: vec3f, depth: f32) -> vec3f {
  return ocean_displace(offset, vertical, length(offset), depth);
}

// `bed` is the lit seabed; it is ignored below WATER_BED_DEPTH.
fn water_shade(sea: vec3f, offset: vec3f, vertical: vec3f, depth: f32, bed: vec3f) -> vec3f {
  // The long axis of the pixel on the water, from the view angle so that it
  // does not jump between triangles. Capped at ten times the short one.
  let distance = length(sea);
  let focal = length(vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y));
  let facing = abs(dot(sea, vertical)) / distance;
  let footprint = 2.0 * distance / (focal * frame.viewport.y * clamp(facing, 0.1, 1.0));

  let surface = ocean_surface(sea, vertical, footprint, depth);
  let color = shade_water(surface.normal, vertical, surface.variance, surface.foam, depth, offset);
  if (depth >= WATER_BED_DEPTH) { return color; }
  let grazing = 1.0 - saturate(dot(surface.normal, -normalize(offset)));
  let reflected = 0.02 + 0.98 * grazing * grazing * grazing * grazing * grazing;
  let seen = exp(-depth * water_EXTINCTION) * (1.0 - reflected) * (1.0 - surface.foam);
  return mix(color, bed, seen);
}
