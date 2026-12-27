// The land of a world without air, for bare.wgsl: noise, the basins with their
// maria and the large young craters. Mirrors airless.ts, formula for formula.

struct airless_Basin {
  at: vec4f,         // xyz: from the tile centre, unit sphere; w: radius, m
  form: vec4f,       // x: depth, m; y: 1 if lava flooded it
}

// A large young crater, whose rays reach far beyond any lattice.
struct airless_Young {
  at: vec4f,         // xyz: from the tile centre; w: radius, m
  east: vec4f,       // xyz: a tangent there; w: how far the rays go, m
  north: vec4f,      // xyz: the tangent across it
}

struct land_Own {
  basins: array<airless_Basin, 12>,
  young: array<airless_Young, 8>,
  shore: f32,        // value of the flood field at the edge of the maria
}

fn land_kept(radius: f32, age: f32) -> f32 {
  return 1.0;
}

// Relief from the noise alone, the basins with their maria and the large young
// craters, into bare_state.
fn land_start(delta: vec3f, spacings: vec2f) {
  let local = delta * body_RADIUS;

  var early: array<f32, 6>;
  for (var i = 0; i < 6; i++) { early[i] = bare_noise(i, local); }
  bare_early = early;
  let relief = 1400.0 * early[0] + 1100.0 * early[1] + 700.0 * early[2] + 400.0 * early[3];
  var h = vec2f(relief);

  // Basins, and the field whose high places lava filled.
  let ragged = 0.2 * early[2] + 0.14 * early[3] + 0.07 * early[4] + 0.035 * early[5];
  var flood = -1.0;
  for (var i = 0; i < 12; i++) {
    let basin = bare.own.basins[i];
    let d = length(delta - basin.at.xyz) * body_RADIUS / basin.at.w * (1.0 + ragged);
    if (d >= 1.8) { continue; }
    if (basin.form.y > 0.0) { flood = max(flood, 1.0 - d); }
    let ring = (d - 1.1) / 0.22;
    h += basin.form.x * (0.3 * exp(-ring * ring) * saturate((1.8 - d) * 2.0) - (1.0 - smoothstep(0.45, 1.15, d)));
  }
  let mare = smoothstep(-0.015, 0.015, flood - bare.own.shore);
  // The land sinks towards the shore over a wider strip than the colour changes in.
  h = mix(h, vec2f(-1700.0) + 0.18 * h, smoothstep(-0.14, 0.03, flood - bare.own.shore));

  var erased = 0.0;  // age of what has wiped the ground here since
  var bright = 0.0;
  var rays = 0.0;
  for (var i = 0; i < 8; i++) {
    let crater = bare.own.young[i];
    let from_ = delta - crater.at.xyz;
    let distance = length(from_) * body_RADIUS;
    if (distance >= crater.east.w) { continue; }
    let radius = crater.at.w;
    let x = distance / radius * (1.0 + 0.08 * early[5] + 0.05 * bare_noise(7, local));
    if (x < 1.6) {
      let fall = saturate((1.6 - x) / 0.6);
      h += bare_weights(2.0 * radius, spacings)
        * bare_profile(x, 2.0 * radius, 0.9, bare_noise(8, local), bare_noise(8 + i % 2, local), bare_jagged(10, local, spacings));
      erased = max(erased, 0.93 * saturate((1.35 - x) / 0.35));
      bright = max(bright, 0.8 * fall);
    }
    // Streaks of thrown dust, each direction with its own strength and length.
    let around = atan2(dot(from_, crater.north.xyz), dot(from_, crater.east.xyz)) * 0.15915494 + 0.5;
    var streak = 0.0;
    for (var k = 0; k < 2; k++) {
      let count = select(37, 113, k == 1);
      let turn = around * f32(count) + 0.6 * early[5];
      let at = floor(turn);
      let t = smoothstep(0.0, 1.0, turn - at);
      let a = hash(vec3i((i32(at) + count) % count, i, k), 0x52415953u);
      let b = hash(vec3i((i32(at) + 1 + count) % count, i, k), 0x52415953u);
      let strength = mix(f32(a & 1023u), f32(b & 1023u), t) / 1023.0;
      let reach = crater.east.w * (0.15 + 0.85 * mix(f32((a >> 10u) & 1023u), f32((b >> 10u) & 1023u), t) / 1023.0);
      let lit = saturate(strength * 2.6 - 1.5);
      streak = max(streak, lit * saturate(1.0 - distance / reach));
    }
    // Rays come in patches and knots, not as even spokes.
    streak *= saturate(0.75 + 0.9 * early[5] + 0.7 * bare_noise(7, local));
    let halo = saturate(1.0 - (x - 1.0) / 2.5);
    rays = max(rays, max(streak * smoothstep(1.2, 3.0, x), 0.45 * halo * halo * step(1.0, x)));
  }

  var tone = 0.0;
  for (var i = bare_LEVEL_NOISE; i < 6; i++) { tone += 0.07 * early[i]; }

  // Lava came in flows, some darker than others.
  let flow = smoothstep(-0.25, 0.25, early[2] + 0.5 * early[4]);
  let base = mix(0.152 * (1.0 + 0.16 * early[2] + 0.14 * early[3]),
    0.064 + 0.018 * flow + 0.012 * early[1] + 0.012 * early[3], mare);
  bare_state = bare_State(vec4f(h, tone, erased), vec4f(bright, rays * (0.12 + 0.05 * bare_noise(9, local)), mare, base), vec4f(1.0, 1.0, 0.0, 0.0));
}

fn land_colour() -> vec3f {
  let s = bare_state;
  let albedo = clamp(s.b.w * (1.0 + s.a.z) + 0.075 * s.b.x + s.b.y, 0.05, 0.3);
  return albedo * mix(vec3f(1.035, 0.995, 0.945), vec3f(0.975, 0.998, 1.045), s.b.z);
}

// The colour where the ground is this steep, the cosine of its slope, in texels of `texel` metres.
fn land_face(colour: vec3f, flatness: f32, height: f32, texel: f32) -> vec3f {
  return colour;
}
