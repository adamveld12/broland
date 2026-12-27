// One face of the cube map of a world with air and sea: the colour of its land
// from the producer's own functions, and a layer of cloud that is not today's
// weather. Appended to terrainCode(); `tile` holds the face: its middle, its
// axes as faceU and faceV, and its number as the slot.

@group(0) @binding(20) var balls_out: texture_storage_2d_array<rgba8unorm, write>;

fn balls_noise(p: vec3f) -> f32 {
  let c = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  var sum = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let o = vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u);
    let w = select(1.0 - u, u, o == vec3u(1u));
    sum += w.x * w.y * w.z * corner(c + vec3i(o), 0x434c4f55u, f - vec3f(o));
  }
  return sum * 1.5;
}

fn balls_fbm(p: vec3f) -> f32 {
  var sum = 0.0;
  var gain = 0.6;
  var q = p;
  for (var i = 0; i < 6; i++) {
    sum += gain * balls_noise(q);
    q = q * 2.03 + 17.0;
    gain *= 0.62;
  }
  return sum;
}

// Cloud by latitude: along the equator and in the storm belts, little over the deserts between.
fn balls_cloud(dir: vec3f) -> f32 {
  let y = abs(dir.z);
  let near = (y - 0.08) / 0.1;
  let dry = (y - 0.42) / 0.15;
  let storm = (y - 0.77) / 0.17;
  let belts = 0.2 * exp(-near * near) - 0.22 * exp(-dry * dry) + 0.2 * exp(-storm * storm);
  // Stretched east to west, and drawn into swirls.
  let p = dir * vec3f(3.0, 3.0, 6.0);
  let swirl = vec3f(balls_noise(p), balls_noise(p + 31.0), balls_noise(p + 57.0));
  let n = balls_fbm(p * 1.3 + 1.6 * swirl);
  return 0.92 * smoothstep(-0.08, 0.62, n + belts);
}

@compute @workgroup_size(8, 8)
fn balls_planet(@builtin(global_invocation_id) id: vec3u) {
  let side = textureDimensions(balls_out).x;
  if (any(id.xy >= vec2u(side))) { return; }
  spacings = vec2f(tile.spacing);
  let at = (vec2f(id.xy) + 0.5) / f32(side) * 2.0 - 1.0;
  let dir = normalize(tile.center + at.x * tile.faceU + at.y * tile.faceV);
  var paint: Paint;
  var point = terrain(dir - tile.center, paint);
  // Strata, salt and granite are far smaller than a texel: they would only speckle.
  point.mark = vec4f(0.0);
  let k = climate(dir, point.height, point.air, paint);
  let temperature = k.weather.temperature.x;
  var color: vec3f;
  if (point.height < 0.0) {
    color = mix(vec3f(0.012, 0.035, 0.09), vec3f(0.025, 0.1, 0.13), smoothstep(-250.0, 0.0, point.height));
    color = mix(color, vec3f(0.65, 0.7, 0.76), 1.0 - smoothstep(-12.0, -6.0, temperature + 4.0 * k.breakup));
  } else {
    let shares = biome_weights(k.weather, vec2f(point.height), 0.0, away_from_home(dir), paint);
    color = surface(k, point, 0.0, 0.0, 0.0, shares).rgb;
    let trees = forest_cover(dir, shares, point.height, 0.0, temperature, 0.0, 0.0, vec2f(0.0));
    color = mix(color, trees.rgb, trees.a);
  }
  textureStore(balls_out, id.xy, tile.slot, vec4f(sqrt(color), balls_cloud(dir)));
}
