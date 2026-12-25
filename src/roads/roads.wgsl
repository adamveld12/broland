// Road surfaces and paint, box filtered over the pixel's footprint so that thin
// lines fade to their average instead of shimmering. Sky's lighting is
// prepended.

struct Frame {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  camUp: vec3f,
  camRadius: f32,
  sunDir: vec3f,
  sunAngularRadius: f32,
  viewport: vec2f,
  time: f32,
  camAltitude: f32,
}
@group(0) @binding(0) var<uniform> frame: Frame;

struct Profile {
  surface: vec4f,  // colour, kind
  shoulder: vec4f, // colour, kind
  median: vec4f,   // colour, wear of the surface
  centre: vec4f,   // colour, pattern
  lane: vec4f,
  edge: vec4f,
  widths: vec4f,   // of the centre, lane and edge lines; drive side, 1 right
  // Metres at which the terrain starts to take over, the surface's roughness,
  // and whether it and the shoulder are loose.
  fade: vec4f,
}
@group(1) @binding(0) var<storage, read> profiles: array<Profile>;

// Textures, in the order of SURFACE in profile.ts.
const DIRT = 0;
const GRAVEL = 1;
const ASPHALT = 2;
const CONCRETE = 3;
const DASHED = 2;
const DOUBLE = 3;
// src/roads/profile.ts
const DASH = 3.0;
const DASH_PERIOD = 9.0;

struct Vertex {
  // Camera-relative origin of this mesh; w ranks overlapping meshes.
  @location(0) origin: vec4f,
  @location(1) position: vec3f,
  // Across and along in a ribbon and a gore; a plane in a junction.
  @location(2) coords: vec2f,
  // Ribbon: right and left lane widths, half median, shoulder. Junction:
  // distance inside the roadside, -, -, shoulder. Gore: width.
  @location(3) section: vec4f,
  // lane width, profile * 16 + 4 * merge side + kind, stop lines
  @location(4) extra: vec4f,
}

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) coords: vec2f,
  @location(2) section: vec4f,
  @location(3) lane: f32,
  @location(4) @interpolate(flat) code: u32,
  @location(5) @interpolate(flat) stop: vec2f,
}

@vertex
fn vs(in: Vertex) -> Varyings {
  let p = in.origin.xyz + in.position;
  // Towards the camera without moving on screen: over coarser terrain far off,
  // and over the lower of two arms.
  // The rank's share stays above 2 cm up close.
  let dist = length(p);
  let pull = 0.0015 + 0.004 * smoothstep(100.0, 1000.0, dist) + max(4e-4, 0.02 / dist) * in.origin.w;
  var out: Varyings;
  out.position = frame.viewProj * vec4f(p * (1.0 - pull), 1.0);
  out.offset = p;
  out.coords = in.coords;
  out.section = in.section;
  out.lane = in.extra.x;
  out.code = u32(in.extra.y);
  out.stop = in.extra.zw;
  return out;
}

// The share of a footprint `f` wide around x that the strip of width w around c covers.
fn cover(x: f32, c: f32, w: f32, f: f32) -> f32 {
  return saturate((min(x + 0.5 * f, c + 0.5 * w) - max(x - 0.5 * f, c - 0.5 * w)) / f);
}

fn dashed_sum(v: f32, on: f32, period: f32) -> f32 {
  let k = floor(v / period);
  return k * on + min(v - k * period, on);
}

fn dashes(v: f32, on: f32, period: f32, f: f32) -> f32 {
  return saturate((dashed_sum(v + 0.5 * f, on, period) - dashed_sum(v - 0.5 * f, on, period)) / f);
}

fn hash(p: vec2f) -> f32 {
  var h = (bitcast<u32>(i32(p.x)) * 0x8da6b343u) ^ (bitcast<u32>(i32(p.y)) * 0xd8163841u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise in [-1, 1] on cells of `cell` metres, gone before they shrink to two pixels.
fn grain(p: vec2f, cell: vec2f, f: f32) -> f32 {
  let weight = 1.0 - smoothstep(0.25, 0.7, f / min(cell.x, cell.y));
  if (weight <= 0.0) { return 0.0; }
  let q = p / cell;
  let low = floor(q);
  let t = q - low;
  let u = t * t * (3.0 - 2.0 * t);
  let value = mix(mix(hash(low), hash(low + vec2f(1.0, 0.0)), u.x), mix(hash(low + vec2f(0.0, 1.0)), hash(low + vec2f(1.0, 1.0)), u.x), u.y);
  return (2.0 * value - 1.0) * weight;
}

// Texture of a surface, mean 1.
fn texture_of(kind: i32, p: vec2f, f: f32) -> f32 {
  switch kind {
    case DIRT { return 1.0 + 0.3 * grain(p, vec2f(0.07), f) + 0.3 * grain(p, vec2f(0.5), f) + 0.22 * grain(p, vec2f(1.7, 4.0), f); }
    case GRAVEL { return 1.0 + 0.45 * grain(p, vec2f(0.045), f) + 0.3 * grain(p.yx + 0.6 * p, vec2f(0.21), f) + 0.15 * grain(p, vec2f(1.5), f); }
    case ASPHALT { return 1.0 + 0.45 * grain(p, vec2f(0.025), f) + 0.14 * grain(p, vec2f(0.35), f) + 0.12 * grain(p, vec2f(1.3, 9.0), f); }
    default { return 1.0 + 0.18 * grain(p, vec2f(0.04), f) + 0.07 * grain(p, vec2f(0.6), f) + 0.08 * grain(p, vec2f(2.3, 4.5), f); }
  }
}

// Coverage by a line at `c` across, with its pattern along.
fn paint(pattern: i32, x: f32, c: f32, w: f32, u: f32, fx: f32, fu: f32) -> f32 {
  switch pattern {
    case 0 { return 0.0; }
    case DASHED { return cover(x, c, w, fx) * dashes(u, DASH, DASH_PERIOD, fu); }
    case DOUBLE { return cover(x, c - w, w, fx) + cover(x, c + w, w, fx); }
    default { return cover(x, c, w, fx); }
  }
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let x = in.coords.x;
  let u = in.coords.y;
  let fx = max(length(vec2f(dpdx(x), dpdy(x))), 1e-3);
  let fu = max(length(vec2f(dpdx(u), dpdy(u))), 1e-3);
  let inside = in.section.x;
  let fe = max(fwidth(inside), 1e-3);
  var normal = normalize(cross(dpdx(in.offset), dpdy(in.offset)));
  if (dot(normal, frame.camUp) < 0.0) { normal = -normal; }
  // The finer of the two footprints, or grain would vanish along grazing views.
  let f = sqrt(fx * fu);

  let profile = profiles[in.code >> 4u];
  let kind = in.code & 3u;
  let merge = (in.code >> 2u) & 3u;
  let surface = i32(profile.surface.w);
  let shoulderKind = i32(profile.shoulder.w);
  let shoulder = in.section.w;
  let widths = profile.widths;
  let edgePattern = i32(profile.edge.w);
  var albedo = profile.surface.rgb;
  let rough = profile.fade.y;
  var alpha = 1.0;

  if (kind == 0u) {
    let right = in.section.x;
    let left = in.section.y;
    let median = in.section.z;
    let lane = max(in.lane, 0.5);
    let ax = abs(x);
    let reach = select(left, right, x >= 0.0);
    let beyond = saturate((ax - median - reach) / fx + 0.5);
    albedo *= texture_of(surface, in.coords, f);
    // Wheels wear two tracks in each lane.
    let q = fract((ax - median) / lane) * lane;
    let soft = max(fx, 0.25);
    let share = 1.0 / lane;
    let tracks = mix(cover(q, 0.5 * lane - 0.85, 0.5, soft) + cover(q, 0.5 * lane + 0.85, 0.5, soft), share, smoothstep(0.4, 1.2, fx))
      - share;
    albedo *= 1.0 + profile.median.w * tracks * select(1.0, 0.6 + 0.4 * grain(in.coords, vec2f(0.8, 6.0), f), profile.fade.z > 0.0);
    if (surface == CONCRETE) {
      let joints = max(dashes(u, 0.025, 4.5, fu), cover(q, 0.0, 0.025, fx));
      albedo *= 1.0 - 0.5 * (joints - 0.025 / 4.5);
    }
    if (shoulder > 0.0) {
      albedo = mix(albedo, profile.shoulder.rgb * texture_of(shoulderKind, in.coords, f), beyond);
    }
    var medianShare = 0.0;
    if (median > 0.0) {
      medianShare = saturate((median - ax) / fx + 0.5);
      let turf = profile.median.rgb * (1.0 + 0.4 * grain(in.coords, vec2f(0.08), f) + 0.25 * grain(in.coords, vec2f(1.1), f));
      albedo = mix(albedo, turf, medianShare);
    }

    // Lines between lanes, which close where the side grows too narrow for them.
    let k = round((ax - median) / lane);
    if (k >= 1.0 && k * lane < reach - 0.7) {
      albedo = mix(albedo, profile.lane.rgb, paint(i32(profile.lane.w), ax, median + k * lane, widths.y, u, fx, fu));
    }
    if (right > 0.0 && left > 0.0) {
      let pattern = i32(profile.centre.w);
      var line: f32;
      if (median > 0.0) { line = paint(pattern, ax, median + widths.x, widths.x, u, fx, fu); }
      else { line = paint(pattern, x, 0.0, widths.x, u, fx, fu); }
      albedo = mix(albedo, profile.centre.rgb, saturate(line));
    }
    let w = widths.z;
    var edges = vec2f(paint(edgePattern, x, median + right - w, w, u, fx, fu), paint(edgePattern, x, w - median - left, w, u, fx, fu));
    // Where a fork opens, its side is crossed: short dashes.
    if (merge == 1u) { edges.x = cover(x, median + right - w, w, fx) * dashes(u, 1.0, 2.0, fu); }
    if (merge == 2u) { edges.y = cover(x, w - median - left, w, fx) * dashes(u, 1.0, 2.0, fu); }
    albedo = mix(albedo, profile.edge.rgb, saturate(edges.x + edges.y));

    // Stop lines across the lanes that arrive: against the curve at its start.
    let drive = widths.w;
    let arriving = x * drive;
    let stop = cover(u, in.stop.x + 0.2, 0.4, fu) * saturate(-arriving / fx + 0.5)
      + cover(u, in.stop.y + 0.2, 0.4, fu) * saturate(arriving / fx + 0.5);
    albedo = mix(albedo, vec3f(0.62, 0.62, 0.59), saturate(stop) * (1.0 - medianShare));

    // The pavement's edge, ragged where it is loose. Where a fork opens, the
    // branch beneath shows past the lanes.
    let paved = select(shoulder, 0.0, merge == select(2u, 1u, x >= 0.0));
    var within = median + reach + paved - ax;
    if (x < 0.0 && left + median == 0.0) { within = paved + x; }
    if (select(profile.fade.z, profile.fade.w, shoulder > 0.0) > 0.0) {
      within += 0.22 * grain(in.coords, vec2f(0.22), f) + 0.14 * grain(in.coords, vec2f(1.3), f);
    }
    alpha = saturate(within / fx + 0.5);
  } else if (kind == 1u) {
    albedo *= texture_of(surface, in.coords, f);
    if (shoulder > 0.0) {
      albedo = mix(albedo, profile.shoulder.rgb * texture_of(shoulderKind, in.coords, f), saturate((shoulder - inside) / fe + 0.5));
    }
    if (edgePattern != 0) { albedo = mix(albedo, profile.edge.rgb, cover(inside, shoulder + widths.z, widths.z, fe)); }
  } else {
    albedo *= texture_of(surface, in.coords, f);
    // Chevrons between two lines in the wedge of a fork.
    if (edgePattern != 0) {
      let width = in.section.x;
      let stripes = dashes(u + abs(x - 0.5 * width), 0.5, 2.5, fx + fu) * saturate((width - 0.8) * 2.0);
      let lines = cover(x, widths.z, widths.z, fx) + cover(x, width - widths.z, widths.z, fx);
      albedo = mix(albedo, profile.edge.rgb, saturate(lines + stripes));
    }
  }

  alpha *= 1.0 - smoothstep(profile.fade.x, 2.0 * profile.fade.x, length(in.offset));
  // Or what frays away would still hide the arm beneath.
  if (alpha <= 0.0) { discard; }
  return vec4f(shade_surface(albedo, rough, normal, in.offset) * alpha, alpha);
}
