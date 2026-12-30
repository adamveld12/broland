// Ice on rivers and lakes. ice.ts has the same formulas for the CPU and the
// constants. Sky's lighting is prepended.

fn ice_frost(temperature: f32, speed: f32, foam: f32) -> f32 {
  return -temperature - ice_PER_SPEED * speed - ice_PER_FOAM * foam;
}

// `d` is a unit direction in surface axes.
fn ice_excess(frost: f32, depth: f32, d: vec3f) -> f32 {
  let q = d * body_RADIUS;
  let patchy = saturate(2.0 * (0.65 * precip_noise(q / ice_PATCHES.x) + 0.35 * precip_noise(q / ice_PATCHES.y)) - 0.5);
  let place = 0.55 * min(1.0, depth / ice_SHALLOW) + 0.45 * patchy;
  return frost - ice_START - ice_SPREAD * place;
}

fn ice_cover(excess: f32) -> f32 {
  return smoothstep(0.0, ice_EDGE, excess);
}

// Share of a lake's waves at a spot: none wherever the ragged edge of the ice may reach.
fn ice_still(excess: f32) -> f32 {
  return 1.0 - ice_cover(excess + ice_RAGGED);
}

// Fine detail lies on the still-water pattern, which keeps its precision near
// the camera and repeats every ice_PERIOD metres: `cells` of noise fit into that.
fn ice_noise(at: vec2f, cells: f32, face: u32) -> f32 {
  let p = at * (cells / ice_PERIOD);
  let base = floor(p);
  let f = p - base;
  let s = f * f * (3.0 - 2.0 * f);
  let n = i32(cells);
  let a = ((vec2i(base) % n) + n) % n;
  let b = (a + 1) % n;
  let z = i32(face);
  return mix(mix(precip_hash(vec3i(a, z)), precip_hash(vec3i(b.x, a.y, z)), s.x),
    mix(precip_hash(vec3i(a.x, b.y, z)), precip_hash(vec3i(b, z)), s.x), s.y);
}

// The ice over a pixel, premultiplied. `excess` is from ice_excess, `snow` the
// fresh snow lying, cm, `still` and `face` the place on the still-water pattern,
// `footprint` the size of the pixel in metres.
fn ice_surface(excess: f32, depth: f32, snow: f32, up: vec3f, still: vec2f, face: u32, footprint: f32, offset: vec3f) -> vec4f {
  let q = up * body_RADIUS;
  // Each detail gives way to its mean before it is small enough to shimmer.
  let fine = mix(ice_noise(still, 220.0, face), 0.5, smoothstep(0.6, 1.2, footprint));
  let mid = mix(ice_noise(still, 50.0, face), 0.5, smoothstep(3.0, 6.0, footprint));
  let grey = smoothstep(0.3, ice_THICK, excess + 0.8 * (mid - 0.5));
  // Frozen-in patches.
  let patches = mix(precip_noise(q / 37.0), 0.5, smoothstep(10.0, 20.0, footprint));
  let white = mix(vec3f(0.27, 0.33, 0.38), vec3f(0.46, 0.52, 0.57), smoothstep(0.3, 0.72, 0.6 * patches + 0.4 * mid));
  var albedo = mix(vec3f(0.012, 0.025, 0.035), white, grey);
  // Cracks: a few wandering contour lines, thinning away with distance.
  let aa = footprint / 25.0;
  if (aa < 0.05) {
    // Where two noises cross, which closes on itself less than one noise's contours.
    let bent = still + 5.0 * vec2f(ice_noise(still, 110.0, face), ice_noise(still.yx, 110.0, face))
      + 1.2 * vec2f(ice_noise(still, 440.0, face), ice_noise(still.yx, 440.0, face));
    let line = abs(ice_noise(bent, 22.0, face) - ice_noise(bent + vec2f(137.0, 61.0), 22.0, face));
    let crack = (1.0 - smoothstep(0.0, 0.006 + aa, line)) * (0.006 / (0.006 + aa)) * smoothstep(0.35, 0.6, patches);
    albedo = mix(albedo, vec3f(0.55, 0.63, 0.68), crack);
  }
  // Snow lies as on the ground around, but the wind sweeps some of it bare.
  let drifts = 0.7 * precip_noise(q / 90.0 + 17.0) + 0.3 * precip_noise(q / 23.0);
  let swept = smoothstep(0.57, 0.72, mix(drifts, 0.5, smoothstep(10.0, 25.0, footprint)));
  let cover = sky_snowCover(snow, 1.0, fine, 1.0 - smoothstep(0.1, 0.5, footprint)) * (1.0 - 0.9 * swept);
  albedo = mix(albedo, sky_SNOW, cover);
  let color = shade_filmed(albedo, mix(0.2, 0.7, cover), up, offset, 1.0, 0.0, 0.7 * (1.0 - cover));
  // Thin ice is clear: the shallow bed shows through.
  let alpha = max(max(1.0 - 0.6 * exp(-0.75 * depth), grey), cover);
  return vec4f(color * alpha, alpha);
}
