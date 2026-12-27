// The land of a moon too small to be round, for bare.wgsl. Mirrors moonlet.ts,
// formula for formula, which puts the counts, sizes and colours before it.

struct moonlet_Crater {
  at: vec4f,         // xyz: from the tile centre, unit sphere; w: radius, m
  form: vec4f,       // x: how fresh; y: the noise that ruffles it
}

struct moonlet_Groove {
  side: vec4f,       // xyz: normal of its plane; w: the tile centre's distance from that, unit sphere
  along: vec4f,      // xyz: the way it runs; w: half its width, m
  form: vec4f,       // depth, and where it starts and ends, m from the middle of the first crater
}

struct land_Own {
  first: vec4f,      // xyz: direction of the first crater; w: height of the smooth shape at the tile centre, m
  from_first: vec4f, // xyz: the same direction from the tile centre
  pale: vec4f,       // xyz: from the tile centre; w: radius, m
  craters: array<moonlet_Crater, moonlet_CRATERS>,
  grooves: array<moonlet_Groove, moonlet_GROOVES>,
}

fn land_kept(radius: f32, age: f32) -> f32 {
  return 1.0;
}

// Height of the smooth shape, from the tile centre's: worked out from the whole
// radius it would round off to millimetres, which show as facets close by.
fn moonlet_level(delta: vec3f) -> f32 {
  let here = dot(bare.center * bare.center, body_SQUARES);
  let more = dot(body_SQUARES, delta * (2.0 * bare.center + delta));
  let a = sqrt(here);
  let b = sqrt(here + more);
  return bare.own.first.w - body_RADIUS * more / (a * b * (a + b));
}

fn land_start(delta: vec3f, spacings: vec2f) {
  let local = delta * body_RADIUS;
  var e: array<f32, 6>;
  for (var i = 0; i < 6; i++) { e[i] = bare_noise(i, local); }
  bare_early = e;
  var h = vec2f(moonlet_level(delta) + moonlet_UNEVEN * (e[0] + 0.6 * e[1] + 0.35 * e[2] + 0.2 * e[3]));

  var erased = 0.0;
  var dark = 0.0;
  for (var i = 0; i < moonlet_CRATERS; i++) {
    let crater = bare.own.craters[i];
    let radius = crater.at.w;
    let distance = length(delta - crater.at.xyz) * body_RADIUS;
    if (distance >= 1.8 * radius) { continue; }
    let x = distance / radius * (1.0 + (1.0 - moonlet_DUST) * (0.08 * e[4] + 0.06 * e[5]));
    if (x >= 1.6) { continue; }
    let w = bare_weights(2.0 * radius, spacings);
    let index = i32(crater.form.y);
    h += w * bare_profile(x, 2.0 * radius, crater.form.x, bare_noise(index, local), 0.0, moonlet_RUGGED * bare_jagged(index, local, spacings));
    erased = max(erased, 0.75 * w.x * saturate((1.35 - x) / 0.35));
    dark = max(dark, w.x * saturate((0.9 - x) / 0.4));
  }

  var dig = vec2f(0.0);
  let dir = bare.center + delta;
  let beads = 0.75 + 0.7 * bare_noise(7, local);
  for (var i = 0; i < moonlet_GROOVES; i++) {
    let groove = bare.own.grooves[i];
    let half_ = groove.along.w;
    let across = abs(groove.side.w + dot(delta, groove.side.xyz)) * body_RADIUS;
    if (across >= half_) { continue; }
    let out_ = atan2(dot(dir, groove.along.xyz), dot(dir, bare.own.first.xyz)) * body_RADIUS;
    let share = smoothstep(groove.form.y, groove.form.y + 700.0, out_) * (1.0 - smoothstep(groove.form.z - 2500.0, groove.form.z, out_));
    let x = across / half_;
    let cut = 1.0 - x * x;
    dig = max(dig, bare_weights(2.0 * half_, spacings) * (groove.form.x * share * cut * cut));
  }
  h -= dig * beads;

  let ragged = 0.5 * e[2] + 0.4 * e[3] + 0.3 * e[4] + 0.2 * e[5];
  let pale = 1.0 - smoothstep(0.35, 1.15, length(delta - bare.own.pale.xyz) * body_RADIUS / bare.own.pale.w + ragged);
  // Stones lie in fields, with bare dust between.
  let stones = smoothstep(-0.12, 0.3, bare_noise(8, local) + 0.7 * bare_noise(10, local));
  let tone = 0.09 * e[3] + 0.07 * e[4] + 0.07 * e[5] - 0.14 * dark;
  bare_state = bare_State(vec4f(h, tone, erased), vec4f(0.0, pale, moonlet_DUST, 1.0),
    vec4f(1.0 - 0.5 * moonlet_DUST, (0.12 + 0.6 * stones) * (1.0 - 0.6 * moonlet_DUST), 0.0, 0.0));
}

fn land_colour() -> vec3f {
  let s = bare_state;
  return mix(moonlet_COLOUR, moonlet_PALE, s.b.y) * (1.0 + s.a.z + 0.3 * s.b.x);
}

// Dust slides off what is steep and leaves it paler.
fn land_face(colour: vec3f, flatness: f32, height: f32, texel: f32) -> vec3f {
  return colour * (1.0 + 0.4 * smoothstep(0.3, 0.65, sqrt(max(1.0 - flatness * flatness, 0.0))));
}
