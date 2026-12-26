// The daily temperature swing and the dew point over land, as local.ts has them.
// `moist` is the climate's moisture and `cover` the share of the sky with cloud.

// Degrees over the day's mean. `warmest` is the horizontal part of the direction
// to the sun, turned to where it is warmest now.
fn air_swing(d: vec3f, warmest: vec2f, moist: f32, cover: f32) -> f32 {
  let along = dot(d.xy, warmest);
  let after = warmest.x * d.y - warmest.y * d.x;
  let size = length(vec2f(along, after)) + 1e-6;
  let hour = atan2(after, along + 1e-6);
  return size * cos(hour - 0.365 * (1.0 - along / size)) * mix(11.0, 4.0, smoothstep(0.1, 0.8, moist)) * (1.0 - 0.6 * cover);
}

// Degrees between temperature and dew point, on the day's mean. Ordinary moist
// low ground under fair cumulus has its cloud base at 1200 to 1300 m by this.
fn air_gap(moist: f32, cover: f32, humid: f32) -> f32 {
  return 10.4 - 6.0 * (moist - 0.65) - 3.0 * (min(cover, 0.6) - 0.1) - 4.0 * humid
    + 6.0 * (1.0 - smoothstep(0.1, 0.5, moist)) - 4.5 * smoothstep(0.4, 1.0, moist);
}
