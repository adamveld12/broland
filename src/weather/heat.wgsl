// The season's share of the temperature, as heat.ts has it.

// Degrees over the yearly mean where `land` of the surroundings is land; `z` is
// the sine of the latitude, `season` land's and sea's. seasonAt in heat.ts.
fn heat_season(z: f32, land: f32, season: vec2f) -> f32 {
  let sea = ${SWING_SEA} * smoothstep(0.0, 0.6, abs(z)) * sign(z) * season.y;
  return sea + (${SWING_LAND} * z * abs(z) * season.x - sea) * land;
}
