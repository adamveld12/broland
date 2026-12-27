// The share of the star's disc that another disc covers; as eclipse.ts.
fn eclipse_covered(star: f32, other: f32, apart: f32) -> f32 {
  if (apart >= star + other) { return 0.0; }
  if (apart <= abs(star - other)) { return min(other * other / (star * star), 1.0); }
  let a = acos(clamp((apart * apart + star * star - other * other) / (2.0 * apart * star), -1.0, 1.0));
  let b = acos(clamp((apart * apart + other * other - star * star) / (2.0 * apart * other), -1.0, 1.0));
  let lens = star * star * (a - 0.5 * sin(2.0 * a)) + other * other * (b - 0.5 * sin(2.0 * b));
  return saturate(lens / (3.14159265359 * star * star));
}

// Share of the star hidden from a point by a ball: `toStar` unit, `to` from the
// point to the ball's centre.
fn eclipse_share(toStar: vec3f, starAngle: f32, to: vec3f, radius: f32) -> f32 {
  let distance = length(to);
  let dir = to / distance;
  // The length of the cross product holds small angles, which acos loses.
  let apart = atan2(length(cross(toStar, dir)), dot(toStar, dir));
  return eclipse_covered(starAngle, asin(min(radius / distance, 1.0)), apart);
}
