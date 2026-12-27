// The large features of a world that has air but no sea or life, for bare.wgsl.
// Mirrors arid.ts, formula for formula, which puts the counts and sizes before it.

// The ellipse of the lowlands: middle and height of the highlands, and its axes with one over their lengths.
struct arid_Low {
  at: vec4f,
  east: vec4f,
  north: vec4f,
  height: vec4f,
}

struct arid_Cap {
  polar: vec4f,      // xy: unit direction of the tile's centre from the pole; z: how far out it is, unit sphere; w: its place between two troughs
  form: vec4f,       // radius, height, height of the plain under it, depth of its troughs, m
  ice: vec4f,        // xyz: middle of the bright ice, from the tile centre; w: radius, m
  turn: vec4f,       // x: which way the troughs wind; 1 in the north
}

struct arid_Trough {
  at: vec4f,         // xyz: its start, from the tile centre; w: how far blocks stand on its floor
  along: vec4f,      // xyz: to its end; w: 1 over the square of that
  floor: vec4f,      // xy: half its width at both ends, m; zw: height of its floor there
}

struct arid_Slide {
  at: vec4f,         // w: radius of the bowl it left, m
  run: vec4f,        // x: how far it ran, m
}

struct arid_Shield {
  at: vec4f,         // w: radius, m
  form: vec4f,       // rise less the cliff, the cliff, radius of the caldera and its depth, m
  east: vec4f,       // w: latitude
}

struct arid_Round {
  at: vec4f,         // w: radius, m
  form: vec4f,       // x: depth, m, or how dark
}

struct land_Own {
  low: arid_Low,
  rise: arid_Round,
  caps: array<arid_Cap, 2>,
  troughs: array<arid_Trough, arid_TROUGHS>,
  slides: array<arid_Slide, arid_SLIDES>,
  shields: array<arid_Shield, arid_SHIELDS>,
  basins: array<arid_Round, arid_BASINS>,
  dunes: array<vec4f, arid_DUNES>,
  shades: array<arid_Round, arid_SHADES>,
}

const arid_TURN = 6.283185307;

// Wind and sand have worn the small craters away, and ice and dunes lie over them.
fn land_kept(radius: f32, age: f32) -> f32 {
  return saturate((age - 0.92 * (1.0 - saturate(log2(radius / 40.0) / 7.0))) * 8.0)
    * (1.0 - max(saturate(bare_state.b.w), saturate(bare_state.c.z)) * (1.0 - smoothstep(400.0, 3000.0, radius)));
}

// A slope of `rise` metres in layers.
fn arid_steps(rise: f32, layer: f32, share: f32) -> f32 {
  let at = rise / layer;
  return mix(rise, layer * (floor(at) + smoothstep(0.3, 0.9, fract(at))), share);
}

// The land's noises as they are, for both spacings.
var<private> arid_raw: array<f32, arid_NEAR>;

fn arid_weight(i: i32, spacing: f32) -> f32 {
  return bare_weights(bare.noises[i].wavelength, vec2f(spacing)).x;
}

fn arid_crest(t: f32) -> f32 {
  return select(0.5 + 0.5 * cos(3.14159265 * (t - 0.7) / 0.3), 0.5 - 0.5 * cos(3.14159265 * t / 0.7), t < 0.7);
}

// Place between two crests of the dunes on noise `i`'s lattice.
fn arid_row(i: i32, polar: bool, local: vec3f, bend: f32) -> f32 {
  let o = bare.noises[i];
  return fract(select(o.frac.z + local.z / o.wavelength, o.frac.x + local.x / o.wavelength, polar) + bend);
}

fn arid_land(delta: vec3f, spacing: f32) -> bare_State {
  let R = body_RADIUS;
  let dir = bare.center + delta;
  let local = delta * R;
  var n = arid_raw;
  for (var i = 6; i < arid_NEAR; i++) { n[i] *= arid_weight(i, spacing); }

  // Highlands, and the ellipse of the lowlands.
  let lowland = bare.own.low;
  let lx = dot(dir, lowland.east.xyz);
  let ly = dot(dir, lowland.north.xyz);
  let across = length(vec2f(lx, ly));
  let reach = atan2(across, dot(dir, lowland.at.xyz)) * length(vec2f(lx * lowland.east.w, ly * lowland.north.w)) / max(across, 1e-6);
  let low = 1.0 - smoothstep(0.95, 1.05, reach + 0.05 * n[2] + 0.035 * n[3] + 0.022 * n[4] + 0.014 * n[5] + 0.008 * n[6] + 0.005 * n[7]);
  var h = mix(lowland.at.w + 700.0 * n[0] + 600.0 * n[1] + 450.0 * n[2] + 280.0 * n[3],
    lowland.height.x + 250.0 * n[1] + 130.0 * n[2] + 70.0 * n[3], low);
  var smooth_ = low;
  var rough = 1.0;
  // Stones lie in fields, with bare dust between.
  var stony = 0.12 + 0.75 * smoothstep(-0.12, 0.3, n[10] + 0.7 * n[12]);
  var dark = 0.4 + 0.3 * n[1] + 0.3 * n[2] + 0.35 * n[3] + 0.3 * n[4] + 0.25 * n[5] + 0.2 * n[6] + 0.12 * n[7];

  let rise = bare.own.rise;
  let swell = 1.0 - smoothstep(0.0, 1.0, length(delta - rise.at.xyz) * R / rise.at.w * (1.0 + 0.12 * n[1] + 0.08 * n[2]));
  h += rise.form.x * swell;
  let lava = smoothstep(0.08, 0.35, swell);
  smooth_ = max(smooth_, lava);
  var erased = max(0.93 * low, 0.97 * lava);

  for (var i = 0; i < arid_BASINS; i++) {
    let basin = bare.own.basins[i];
    let d = length(delta - basin.at.xyz) * R / basin.at.w * (1.0 + 0.16 * n[2] + 0.1 * n[3] + 0.06 * n[4] + 0.03 * n[5]);
    if (d >= 1.8) { continue; }
    let ring = (d - 1.12) / 0.2;
    let floor_ = 1.0 - smoothstep(0.5, 1.12, d);
    h += basin.form.x * (0.14 * exp(-ring * ring) * saturate((1.8 - d) * 2.0) - floor_);
    smooth_ = max(smooth_, floor_);
    erased = max(erased, 0.92 * floor_);
  }

  // Shield volcanoes, with a cliff round the foot of the greatest and pits at the top.
  for (var i = 0; i < arid_SHIELDS; i++) {
    let shield = bare.own.shields[i];
    let from_ = delta - shield.at.xyz;
    let distance = length(from_) * R;
    let radius = shield.at.w;
    if (distance >= 1.25 * radius) { continue; }
    let x = distance / radius * (1.0 + 0.05 * n[4] + 0.035 * n[5] + 0.022 * n[6]
      + 0.022 * abs(n[7]) + 0.014 * abs(n[8]) + 0.007 * abs(n[9]) + 0.003 * abs(n[10]) - 0.01);
    let edge = 1.0 - smoothstep(0.975, 1.012, x);
    let te = dot(from_, shield.east.xyz);
    let tn = from_.z * cos(shield.east.w) - (from_.x * shield.east.y - from_.y * shield.east.x) * sin(shield.east.w);
    let turn = atan2(tn, select(te, 1.0, distance < 0.01)) / arid_TURN + 0.5;
    // Lava ran down it in long narrow flows.
    var flows = 0.0;
    for (var k = 0; k < 2; k++) {
      let count = select(89, 331, k == 1);
      let place = turn * f32(count) + select(1.4, 2.2, k == 1) * n[5] + 0.7 * n[6];
      let cell = i32(floor(place));
      let t = smoothstep(0.0, 1.0, fract(place));
      let a = hash(vec3i((cell + count) % count, i, k), 0x4c415641u);
      let b = hash(vec3i((cell + 1 + count) % count, i, k), 0x4c415641u);
      flows += select(0.6, 0.4, k == 1) * (mix(f32(a & 1023u), f32(b & 1023u), t) / 511.5 - 1.0)
        * saturate(distance * 6.2832 / f32(count) / (3.0 * spacing) - 1.0);
    }
    flows *= smoothstep(0.08, 0.3, x) * edge;
    let cliff = shield.form.y;
    let top = h + shield.form.x + cliff;
    var foot = 0.0;
    if (cliff > 0.0) { foot = arid_steps(cliff * edge, arid_LAYER, 0.25 * arid_weight(9, spacing)); }
    h += foot + shield.form.x * max(0.0, 1.0 - pow(x, 1.4)) + 220.0 * flows;
    let caldera = shield.form.z;
    for (var k = 0; k < 3; k++) {
      let roll = hash(vec3i(k, i, 5), arid_SEED);
      let out_ = select(0.55 * caldera, 0.0, k == 0);
      let size = caldera * select(0.35 + 0.25 * f32(roll & 1023u) / 1023.0, 0.85, k == 0);
      let angle = f32((roll >> 10u) & 1023u) / 163.0;
      let d = length(vec2f(te * R - out_ * cos(angle), tn * R - out_ * sin(angle))) / size * (1.0 + 0.1 * n[6] + 0.07 * n[7] + 0.05 * n[8] + 0.03 * n[9]);
      let floor_ = top - shield.form.w * select(0.85 + 0.15 * f32(k) * f32((roll >> 20u) & 1023u) / 1023.0, 0.7, k == 0);
      h = min(h, mix(h, floor_, 1.0 - smoothstep(0.86, 1.0, d)));
    }
    smooth_ = max(smooth_, edge);
    erased = max(erased, 1.1 * edge);
    dark += (0.7 + 0.45 * flows - 0.3 * x - dark) * 0.85 * select(smoothstep(0.0, 0.6, 1.0 - x), edge, cliff > 0.0);
  }

  // The caps: domes of layers, cut by troughs that wind out from the pole.
  var ice = 0.0;
  var dust = 0.0;
  let north = dir.z > 0.0;
  let cap = bare.own.caps[select(1, 0, north)];
  let from_centre = cap.polar.z + dot(cap.polar.xy, delta.xy);
  let from_line = cap.polar.x * delta.y - cap.polar.y * delta.x;
  let out_unit = length(vec2f(from_centre, from_line));
  let out_ = out_unit * R;
  if (out_ < 1.4 * cap.form.x) {
    let ragged = 0.09 * n[2] + 0.07 * n[3] + 0.05 * n[4] + 0.03 * n[5] + 0.016 * n[6] + 0.008 * n[7] + 0.004 * n[8];
    let u = out_ / cap.form.x * (1.0 + ragged);
    let under = 1.0 - smoothstep(1.0, 1.25, u);
    h = mix(h, cap.form.z + 0.12 * (h - cap.form.z), under);
    smooth_ = max(smooth_, under);
    let inner = saturate(1.0 - u);
    let thick = arid_steps(cap.form.y * (0.36 * smoothstep(0.0, 13000.0 / cap.form.x, inner) + 0.64 * inner * (1.0 + u)), arid_CAP_LAYER,
      0.55 * arid_weight(9, spacing) * (1.0 - smoothstep(0.02, 0.06, inner)));
    // From the tile's centre on, whose own place is known exactly.
    let further = (2.0 * dot(cap.polar.xy, delta.xy) * cap.polar.z + dot(delta.xy, delta.xy)) / max(out_unit + cap.polar.z, 1e-9);
    let round_ = atan2(from_line, select(from_centre, 1.0, out_unit < 1e-8));
    let winding = fract(cap.polar.w + further * R / arid_TROUGH - cap.turn.x * arid_ARMS * round_ / arid_TURN
      + 0.5 * n[2] + 0.45 * n[3] + 0.22 * n[4] + 0.07 * n[5]);
    let cut = smoothstep(0.02, 0.15, winding) * (1.0 - smoothstep(0.15, 0.42, winding));
    let deep = smoothstep(50000.0, 130000.0, out_) * saturate(0.75 + 1.1 * n[4] + 0.6 * n[3]) * smoothstep(0.01, 0.06, inner);
    h += thick - cap.form.w * cut * deep;
    let dome = smoothstep(0.0, 0.004, inner);
    let wide = length(delta - cap.ice.xyz) * R / cap.ice.w * (1.0 + ragged) + 0.05 * n[6] + 0.05 * n[7] + 0.05 * n[8] + 0.03 * n[9];
    ice = 1.0 - smoothstep(0.985, 1.005, wide);
    // The wall towards the equator shows its layers; the ice thins to its edge.
    dust = saturate(0.95 * deep * smoothstep(0.01, 0.06, winding) * (1.0 - smoothstep(0.13, 0.2, winding))
      + 0.85 * smoothstep(0.8, 1.0, wide) + 0.25 * n[4] + 0.15 * n[5] - 0.05);
    // The warm south side of its ice is eaten into flat-floored pits.
    if (!north) { h -= 9.0 * ice * smoothstep(0.12, 0.2, n[13]); }
    erased = max(erased, 1.2 * (1.0 - smoothstep(0.98, 1.1, u)));
    stony *= 1.0 - max(0.9 * dome, ice);
    rough *= 1.0 - 0.85 * ice;
    dark = mix(dark, 0.25, dome);
  }

  // Canyons: walls that rise from the edge of the nearest floor, whose height goes over from one stretch to the next.
  let spurs = 26000.0 * n[4] + 17000.0 * n[5] - 9000.0 * abs(n[6]) - 6000.0 * abs(n[7]) - 3200.0 * abs(n[8]) - 1600.0 * abs(n[9])
    - 700.0 * abs(n[10]) - 300.0 * abs(n[11]) + 4500.0;
  // They wind: the ground is looked up some way aside.
  let aside = delta + vec3f(8000.0 * n[4] + 3500.0 * n[6], 8000.0 * n[5] - 2200.0 * n[7], 7000.0 * n[5] - 5000.0 * n[4] + 1500.0 * n[8]) / R;
  var up = 1e6;
  var level = 0.0;
  var shares = 0.0;
  var inside = 0.0;
  var blocks = 0.0;
  for (var i = 0; i < arid_TROUGHS; i++) {
    let trough = bare.own.troughs[i];
    let from_ = aside - trough.at.xyz;
    let along = saturate(dot(from_, trough.along.xyz) * trough.along.w);
    let v = from_ - along * trough.along.xyz;
    let radial = dot(v, dir);
    // On the far side of the world.
    if (radial > 0.1) { continue; }
    let half_ = mix(trough.floor.x, trough.floor.y, along);
    let beyond = sqrt(max(dot(v, v) - radial * radial, 0.0)) * R - half_ + spurs * min(1.0, 0.3 + half_ / 30000.0);
    if (beyond > 40000.0) { continue; }
    up = min(up, max(beyond, 0.0));
    let share = exp(-max(beyond, -half_) / 12000.0) - 0.0357;
    level += share * mix(trough.floor.z, trough.floor.w, along);
    shares += share;
    let floor_ = 1.0 - smoothstep(-3000.0, 1500.0, beyond);
    inside = max(inside, floor_);
    blocks = max(blocks, trough.at.w * floor_);
  }
  var fallen = 0.0;
  for (var i = 0; i < arid_SLIDES; i++) {
    let slide = bare.own.slides[i];
    let distance = length(delta - slide.at.xyz) * R;
    if (distance > 2.0 * slide.run.x) { continue; }
    up = min(up, max(distance - slide.at.w + 0.35 * spurs, 0.0));
    let f = distance / slide.run.x * (1.0 + 0.3 * n[5] + 0.25 * n[6] + 0.12 * n[7]);
    fallen = max(fallen, saturate((1.0 - f) * 22.0) * (450.0 + 500.0 * saturate(1.0 - f)) * (1.0 + 0.5 * n[7] + 0.5 * n[8] + 0.4 * n[9]));
  }
  var wall = 1e9;
  if (shares > 0.0) { wall = level / shares + up * (0.3 + 0.34 * saturate(up / 9000.0)); }
  if (wall < h) {
    let slope = saturate((h - wall) / 300.0);
    let layers = 0.3 * arid_weight(9, spacing) * (1.0 - inside) * saturate((h - wall) / arid_LAYER);
    let floor_ = 90.0 * n[7] + 60.0 * n[8] + 30.0 * n[9] + 1500.0 * blocks * smoothstep(-0.02, 0.2, n[7] + 0.5 * n[8] + 0.15 * n[9]);
    h = min(h, arid_steps(wall, arid_LAYER, layers) + inside * slope * (floor_ + fallen));
    smooth_ = max(smooth_, slope);
    erased = max(erased, 1.08 * slope);
    ice *= 1.0 - slope;
    dust *= 1.0 - slope;
    dark = mix(dark, 0.95 + 0.6 * n[4] + 0.4 * n[6], inside * slope);
  }

  // Dunes, in rows across the wind: a long back and a short steep face.
  var sand = 0.0;
  for (var i = 0; i < arid_DUNES; i++) {
    let field = bare.own.dunes[i];
    let x = length(delta - field.xyz) * R / field.w + 0.35 * n[4] + 0.3 * n[5] + 0.2 * n[6] + 0.12 * n[7];
    sand = max(sand, 1.0 - smoothstep(0.78, 0.95, x));
  }
  sand *= 1.0 - smoothstep(0.0, 0.6, ice);
  if (sand > 0.0) {
    let polar = abs(dir.z) > 0.75;
    let big = saturate(0.62 + 1.1 * n[11] + 0.5 * n[9]);
    h += sand * (arid_weight(13, spacing) * 42.0 * big * arid_crest(arid_row(12, polar, local, 0.9 * n[10] + 0.35 * n[11]))
      + arid_weight(15, spacing) * 4.5 * arid_crest(arid_row(14, polar, local, 1.2 * n[12] + 0.5 * n[13]))
      + arid_weight(18, spacing) * 0.16 * arid_crest(arid_row(17, polar, local, 2.0 * n[14])));
    stony *= 1.0 - sand;
    rough *= 1.0 - 0.85 * sand;
  }

  for (var i = 0; i < arid_SHADES; i++) {
    let shade_ = bare.own.shades[i];
    let x = length(delta - shade_.at.xyz) * R / shade_.at.w + 0.5 * n[2] + 0.5 * n[3] + 0.35 * n[4] + 0.25 * n[5] + 0.15 * n[6];
    dark += shade_.form.x * (1.0 - smoothstep(0.2, 1.1, x)) * (1.0 - ice);
  }

  let tone = 0.06 * n[4] + 0.06 * n[5] + 0.05 * n[6] + 0.05 * n[7];
  // On ice, the dust that veils it.
  let veil = mix(smoothstep(0.05, 0.95, dark), dust, saturate(ice));
  return bare_State(vec4f(h, h, tone, erased), vec4f(0.0, veil, smooth_, ice), vec4f(rough, stony, sand, 0.0));
}

fn land_start(delta: vec3f, spacings: vec2f) {
  for (var i = 0; i < arid_NEAR; i++) {
    var value = 0.0;
    if (i < 6 || arid_weight(i, spacings.x) > 0.0) { value = bare_noise(i, delta * body_RADIUS); }
    arid_raw[i] = value;
    if (i < 6) { bare_early[i] = value; }
  }
  bare_state = arid_land(delta, spacings.x);
  if (spacings.y != spacings.x) { bare_state.a.y = arid_land(delta, spacings.y).a.x; }
}

fn land_colour() -> vec3f {
  let s = bare_state;
  let swept = mix(arid_dust, arid_dark, s.b.y) * (1.0 + s.a.z);
  let ground = mix(mix(swept, arid_rock, 0.6 * saturate(s.b.x)), arid_sand, 0.85 * saturate(s.c.z));
  return mix(ground, mix(arid_frost, arid_veil, s.b.y) * (1.0 + 0.15 * s.a.z), saturate(s.b.w));
}

// Layers about `thick` metres thick, each of its own shade, -1 to 1, as far as a texel that spans `rise` metres shows them.
fn arid_layers(height: f32, thick: f32, rise: f32) -> f32 {
  let seen = saturate(thick / (2.0 * rise) - 1.0);
  if (seen <= 0.0) { return 0.0; }
  let at = height / thick;
  let i = i32(floor(at));
  let a = hash(vec3i(i, i32(thick), 0), arid_SEED);
  let b = hash(vec3i(i + 1, i32(thick), 0), arid_SEED);
  return seen * (mix(f32(a & 1023u), f32(b & 1023u), smoothstep(0.25, 0.75, fract(at))) / 511.5 - 1.0);
}

// Dust slides off what is steep, and the layers show.
fn land_face(colour: vec3f, flatness: f32, height: f32, texel: f32) -> vec3f {
  let slope = sqrt(max(1.0 - flatness * flatness, 0.0));
  let bright = smoothstep(0.35, 0.6, colour.g);
  let steep = mix(smoothstep(0.32, 0.6, slope), 0.8 * smoothstep(0.05, 0.25, slope), bright);
  if (steep <= 0.0) { return colour; }
  let rise = max(slope * texel, 1e-3);
  let layers = 0.34 * arid_layers(height, 170.0, rise) + 0.3 * arid_layers(height, 47.0, rise) + 0.24 * arid_layers(height, 13.0, rise) + 0.2 * arid_layers(height, 3.0, rise);
  return mix(colour, mix(arid_wall, arid_strata, bright) * (1.0 + 0.45 * layers), steep);
}
