// Road surfaces and paint, box filtered over the pixel's footprint so that thin
// lines fade to their average instead of shimmering. Sky's lighting is
// prepended.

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
const COBBLES = 4;
// Across the road and along it.
const SETT = vec2f(0.18, 0.12);
const DASHED = 2;
const DOUBLE = 3;
// src/roads/profile.ts
const DASH = 3.0;
const DASH_PERIOD = 9.0;
// src/roads/rails.ts
const RAIL_REACH = 500.0;
const BEAM = 0.0;
const POST = 1.0;
const CONTACT = 2.0;
// src/roads/bridge.ts
const DECK_PART = 4.0;
const BRIDGE_FADE = 4000.0;
// A ribbon's merge value on a deck, src/roads/mesh.ts.
const ON_DECK = 3u;

struct Vertex {
  // Camera-relative origin of this mesh; w ranks overlapping meshes.
  @location(0) origin: vec4f,
  @location(1) position: vec3f,
  // Across and along in a ribbon and a gore; a plane in a junction.
  @location(2) coords: vec2f,
  // Ribbon: right and left lane widths, half median, shoulder. Junction:
  // distance inside the roadside, -, -, shoulder. Gore: width. Rail: normal
  // (of a shadow, the direction along), part; its coords are up or across and
  // along, and `extra` its height above ground, kind, side of its shadow.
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
  // Wetness and cm of fresh snow.
  @location(6) weather: vec2f,
}

@vertex
fn vs(in: Vertex) -> Varyings {
  var p = in.origin.xyz + in.position;
  // Towards the camera without moving on screen: over coarser terrain far off,
  // and over the lower of two arms.
  // The rank's share stays above 2 cm up close.
  let dist = length(p);
  var pull = 0.0015 + 0.004 * smoothstep(100.0, 1000.0, dist) + max(4e-4, 0.02 / dist) * in.origin.w;
  var out: Varyings;
  out.stop = in.extra.zw;
  // A deck has nothing beneath it to win over, and much behind it that may not.
  let code = u32(in.extra.y);
  let deck = ((code & 3u) == 0u && ((code >> 2u) & 3u) == ON_DECK) || ((code & 3u) == 3u && in.section.w == DECK_PART);
  if (deck) {
    pull = 3e-4 + 0.001 * smoothstep(100.0, 1000.0, dist);
    out.stop = select(out.stop, vec2f(DECK_PART, 1.0 - smoothstep(BRIDGE_FADE, 2.0 * BRIDGE_FADE, dist)), (code & 3u) == 3u);
  } else if ((code & 3u) == 3u) {
    let part = in.section.w;
    // Metres a pixel spans there.
    let pixel = 2.0 * dist / (frame.viewport.y * length(vec3f(frame.viewProj[0].y, frame.viewProj[1].y, frame.viewProj[2].y)));
    var fade = 1.0 - smoothstep(0.7 * RAIL_REACH, RAIL_REACH, dist);
    let up = normalize(frame.camUp * frame.camRadius + p);
    if (part == BEAM) {
      // Never thinner than a pixel and a half, and fainter for what it gained: thinner, it would crawl.
      let wide = max(1.0, 1.5 * pixel / 0.31);
      p += up * (in.coords.x * (wide - 1.0));
      fade /= wide;
    } else if (part == POST) {
      fade *= smoothstep(0.4, 1.2, 0.08 / pixel);
    } else if (part == CONTACT) {
      fade *= 1.0 - smoothstep(60.0, 150.0, dist);
    } else {
      // The shadow of a height `section.x` falls away from the sun, along the
      // rail's slope; past the rail only so far, where the ground may drop.
      let sun = frame.sunDir;
      let muS = dot(sun, up);
      var cast_ = -(sun - up * muS) * (in.extra.x / max(muS, 0.12));
      let along = in.section.xyz;
      let inward = normalize(cross(up, along)) * in.extra.z;
      let across = dot(cast_, inward);
      p += along * dot(cast_, along) + inward * max(across, -0.25);
      fade *= smoothstep(0.02, 0.1, muS) * (1.0 - smoothstep(150.0, 300.0, dist));
    }
    // Solid parts lie where they are; their shadows are drawn like the road under them.
    if (part < CONTACT) { pull = 3e-4 + 0.004 * smoothstep(100.0, 1000.0, dist); }
    out.stop = vec2f(part, fade);
  }
  out.position = frame.viewProj * vec4f(p * (1.0 - pull), 1.0);
  out.offset = p;
  out.coords = in.coords;
  out.section = in.section;
  out.lane = in.extra.x;
  out.code = u32(in.extra.y);
  out.weather = sky_weather(p);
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

struct Texel {
  tint: vec3f, // mean about 1
  tilt: vec2f, // of the normal, across and along
}

// Rounded setts in staggered rows, each of its own tone and domed, with dark,
// mossy joints; an even tone before a pixel spans 1.5 cm.
fn setts(p: vec2f, f: f32) -> Texel {
  let sharp = 1.0 - smoothstep(0.006, 0.015, f);
  let stain = 1.0 + 0.16 * grain(p, vec2f(1.3, 1.9), f) + 0.08 * grain(p, vec2f(0.45), f);
  let moss = smoothstep(0.0, 0.6, grain(p, vec2f(0.7), f));
  let joint = mix(vec3f(0.45), vec3f(0.4, 0.75, 0.2), moss);
  // The share of the ground the stones take, and their tone for a mean of 1.
  var share = 0.8;
  var tone = 1.12;
  var tilt = vec2f(0.0);
  if (sharp > 0.0) {
    let row = floor(p.y / SETT.y);
    let q = vec2f(p.x / SETT.x + 0.5 * (row - 2.0 * floor(0.5 * row)) + 0.25 * hash(vec2f(row, 7.0)), p.y / SETT.y);
    let stone = floor(q);
    let local = (q - stone - 0.5) * SETT;
    let half = 0.5 * SETT - 0.006;
    let corner = abs(local) - half + 0.03;
    let d = length(max(corner, vec2f(0.0))) + min(max(corner.x, corner.y), 0.0) - 0.03;
    let covered = saturate(0.5 - d / f);
    share = mix(share, covered, sharp);
    tone *= 1.0 + 0.45 * (hash(stone) - 0.5) * sharp;
    let out = clamp(local / half, vec2f(-1.0), vec2f(1.0));
    tilt = 0.5 * out * out * out * covered * sharp;
  }
  return Texel(mix(joint, vec3f(tone), share) * stain, tilt);
}

// Texture of a surface.
fn texture_of(kind: i32, p: vec2f, f: f32) -> Texel {
  var tone: f32;
  switch kind {
    case DIRT { tone = 1.0 + 0.3 * grain(p, vec2f(0.07), f) + 0.3 * grain(p, vec2f(0.5), f) + 0.22 * grain(p, vec2f(1.7, 4.0), f); }
    case GRAVEL { tone = 1.0 + 0.45 * grain(p, vec2f(0.045), f) + 0.3 * grain(p.yx + 0.6 * p, vec2f(0.21), f) + 0.15 * grain(p, vec2f(1.5), f); }
    case ASPHALT { tone = 1.0 + 0.45 * grain(p, vec2f(0.025), f) + 0.14 * grain(p, vec2f(0.35), f) + 0.12 * grain(p, vec2f(1.3, 9.0), f); }
    case COBBLES { return setts(p, f); }
    default { tone = 1.0 + 0.18 * grain(p, vec2f(0.04), f) + 0.07 * grain(p, vec2f(0.6), f) + 0.08 * grain(p, vec2f(2.3, 4.5), f); }
  }
  return Texel(vec3f(tone), vec2f(0.0));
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

// Concrete of a deck, its supports and abutments, wet and snowed on as the road is.
fn concrete(in: Varyings, f: f32) -> vec4f {
  let alpha = in.stop.y;
  if (alpha <= 0.0) { discard; }
  var normal = normalize(in.section.xyz);
  // Formwork boards and joints, and streaks down the faces.
  var albedo = vec3f(0.3, 0.29, 0.27) * (1.0 + 0.16 * grain(in.coords, vec2f(0.04), f) + 0.1 * grain(in.coords, vec2f(0.7), f)
    + 0.1 * grain(in.coords, vec2f(0.25, 6.0), f) + 0.08 * grain(in.coords, vec2f(9.0, 0.6), f));
  var gloss = 0.85;
  var film = 0.0;
  let up = normalize(frame.camUp * frame.camRadius + in.offset);
  let flatness = dot(normal, up);
  // What faces the ground stays dry and clear.
  let wet = in.weather.x * saturate(1.0 + flatness);
  if (wet > 0.001 || in.weather.y > 0.05) {
    albedo = sky_wetAlbedo(albedo, wet, 0.6);
    // Only what lies flat holds a film that mirrors the sky; the faces just darken.
    let flat = smoothstep(0.7, 1.0, flatness);
    gloss = mix(gloss, 0.4, wet * flat);
    film = wet * 0.5 * flat;
    // As the road breaks up its snow, whose thin patches need some to have fallen.
    let patches = 0.7 * grain(in.coords, vec2f(1.1, 3.5), f) + 0.3 * grain(in.coords, vec2f(0.4), f);
    let snow = sky_snowCover(in.weather.y, flatness, saturate(0.5 + 0.7 * patches), 1.0 - smoothstep(0.1, 0.5, f))
      * step(0.05, in.weather.y);
    albedo = mix(albedo, sky_SNOW, snow);
    film *= 1.0 - snow;
  }
  // The sun is looked up a little its way: the deck's own shadow is for what lies
  // below, and on its own faces would only blotch the light the ground throws back.
  return vec4f(shade_filmed(albedo, gloss, normal, in.offset, 1.0, 2.0, film) * alpha, alpha);
}

// Galvanised steel, weathered, and what it shades. `v` is up or across, `s` along.
fn rail(in: Varyings, fu: f32, f: f32) -> vec4f {
  let part = in.stop.x;
  var alpha = in.stop.y;
  if (alpha <= 0.0) { discard; }
  let v = in.coords.x;
  let s = in.coords.y;
  if (part == CONTACT) { return vec4f(0.0, 0.0, 0.0, alpha * 0.45 * s * max(1.0 - v * v, 0.0)); }
  // One lookup of the light for all of it: each costs several shadow maps.
  let light = sky_lightAt(in.offset);
  if (part > CONTACT) {
    // The shadow takes away the sun's share of the light on level ground.
    let sun = dot(light.sun, vec3f(0.3, 0.6, 0.1)) * max(light.muS, 0.0);
    let share = sun / max(sun + dot(light.diffuse + sky_u.night, vec3f(0.3, 0.6, 0.1)), 1e-6);
    // Open under the beam but for the posts.
    return vec4f(0.0, 0.0, 0.0, alpha * 0.85 * share * smoothstep(1.0, 0.6, abs(v)));
  }
  let height = in.lane;
  let normal = normalize(in.section.xyz);
  var albedo = vec3f(0.31, 0.32, 0.33) * (1.0 + 0.22 * grain(in.coords, vec2f(0.03), f) + 0.16 * grain(in.coords, vec2f(0.5, 0.07), f)
    + 0.18 * grain(in.coords, vec2f(0.4, 1.7), f));
  // Rust in flecks, and the road's grime thrown up from below.
  let rust = 0.7 * smoothstep(1.3, 1.6, grain(in.coords, vec2f(0.012), f) + grain(in.coords, vec2f(0.35, 0.8), f));
  albedo = mix(albedo, vec3f(0.16, 0.07, 0.03), rust);
  let grime = 0.6 * smoothstep(0.4, 0.0, height + 0.12 * grain(in.coords, vec2f(0.1), f));
  albedo = mix(albedo, vec3f(0.11, 0.085, 0.055), grime);
  var metal = (1.0 - grime) * (1.0 - rust);
  if (part == BEAM) {
    // Lapped joints every fourth metre, and a bolt at each post.
    let lap = cover(s - 4.0 * round(s / 4.0), 0.16, 0.012, fu);
    let bolt = saturate((0.016 - length(vec2f(v, s - 2.0 * round(s / 2.0)))) / max(f, 1e-4) + 0.5);
    albedo *= (1.0 - 0.45 * lap) * (1.0 - 0.6 * bolt);
  }
  let wet = in.weather.x;
  albedo *= 1.0 - 0.15 * wet;
  // Far off a narrow highlight would sparkle.
  let rough = mix(mix(0.5, 0.3, wet), 0.75, max(smoothstep(20.0, 150.0, length(in.offset)), grime));
  // The ground and the rail itself hide part of the sky near the foot.
  let open = mix(0.55, 1.0, smoothstep(0.0, 0.6, height));
  let mirror = reflect(normalize(in.offset), normal);
  let ground = sky_GROUND * (light.sun * max(light.muS, 0.0) + light.diffuse) / sky_PI;
  // What stands in the sun's way, trees for the most part, hides sky as well.
  let around = mix(ground, sky_mirrored(mirror, light, in.offset, rough * rough), smoothstep(-0.25, 0.25, dot(mirror, light.up)))
    * mix(0.5, 1.0, light.solid);
  // The sky and sunlit ground as shade_filmed takes them, and a highlight as a
  // metal gives it: GGX with a high reflectance in its own colour.
  let l = sky_u.sunDir;
  let view = -normalize(in.offset);
  let nl = max(dot(normal, l), 0.0);
  let nv = max(dot(normal, view), 1e-3);
  let facing = dot(normal, light.up);
  let ambient = (light.diffuse * (0.65 + 0.35 * facing) + ground * (sky_PI * (0.5 - 0.5 * facing))) * open + sky_u.night;
  let nh = max(dot(normal, normalize(l + view)), 0.0);
  let a = rough * rough;
  let q = nh * nh * (a * a - 1.0) + 1.0;
  let gloss = a * a / (sky_PI * q * q) * 0.5 / max(nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a), 1e-5);
  let glint = min(light.clearSun * (light.shadow * nl * gloss), vec3f(2000.0));
  let colour = albedo / sky_PI * (1.0 - 0.5 * metal) * (light.sun * nl + ambient)
    + metal * albedo * (around * (1.1 * open) + glint * 0.8);
  return vec4f(colour * alpha, alpha);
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
  // The world directions of across and along, for the normal of what stands proud.
  let px = dpdx(in.offset);
  let py = dpdy(in.offset);
  let cx = dpdx(in.coords);
  let cy = dpdy(in.coords);
  let side_x = cross(py, normal);
  let side_y = cross(normal, px);
  let handed = sign(dot(px, side_x));
  let across = handed * (side_x * cx.x + side_y * cy.x);
  let along = handed * (side_x * cx.y + side_y * cy.y);
  var tilt = vec2f(0.0);

  let profile = profiles[in.code >> 4u];
  let kind = in.code & 3u;
  if (kind == 3u) {
    if (in.stop.x == DECK_PART) { return concrete(in, f); }
    return rail(in, fu, f);
  }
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
    let texel = texture_of(surface, in.coords, f);
    albedo *= texel.tint;
    tilt = texel.tilt;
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
      let side = texture_of(shoulderKind, in.coords, f);
      albedo = mix(albedo, profile.shoulder.rgb * side.tint, beyond);
      tilt = mix(tilt, side.tilt, beyond);
    }
    var medianShare = 0.0;
    if (median > 0.0) {
      medianShare = saturate((median - ax) / fx + 0.5);
      let turf = profile.median.rgb * (1.0 + 0.4 * grain(in.coords, vec2f(0.08), f) + 0.25 * grain(in.coords, vec2f(1.1), f));
      albedo = mix(albedo, turf, medianShare);
      tilt *= 1.0 - medianShare;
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
    let texel = texture_of(surface, in.coords, f);
    albedo *= texel.tint;
    tilt = texel.tilt;
    if (shoulder > 0.0) {
      let side = texture_of(shoulderKind, in.coords, f);
      let verge = saturate((shoulder - inside) / fe + 0.5);
      albedo = mix(albedo, profile.shoulder.rgb * side.tint, verge);
      tilt = mix(tilt, side.tilt, verge);
    }
    if (edgePattern != 0) { albedo = mix(albedo, profile.edge.rgb, cover(inside, shoulder + widths.z, widths.z, fe)); }
  } else {
    let texel = texture_of(surface, in.coords, f);
    albedo *= texel.tint;
    tilt = texel.tilt;
    // Chevrons between two lines in the wedge of a fork.
    if (edgePattern != 0) {
      let width = in.section.x;
      let stripes = dashes(u + abs(x - 0.5 * width), 0.5, 2.5, fx + fu) * saturate((width - 0.8) * 2.0);
      let lines = cover(x, widths.z, widths.z, fx) + cover(x, width - widths.z, widths.z, fx);
      albedo = mix(albedo, profile.edge.rgb, saturate(lines + stripes));
    }
  }

  // The road on a bridge is seen as far as the bridge is.
  let fade = select(profile.fade.x, BRIDGE_FADE, kind == 0u && merge == ON_DECK);
  alpha *= 1.0 - smoothstep(fade, 2.0 * fade, length(in.offset));
  // Or what frays away would still hide the arm beneath.
  if (alpha <= 0.0) { discard; }
  var gloss = rough;
  var film = 0.0;
  let wet = in.weather.x;
  if (wet > 0.001 || in.weather.y > 0.05) {
    let up = normalize(frame.camUp * frame.camRadius + in.offset);
    let flatness = dot(normal, up);
    let porous = select(0.15, 0.8, profile.fade.z > 0.0);
    albedo = sky_wetAlbedo(albedo, wet, porous);
    gloss = mix(rough, rough * mix(0.35, 0.65, porous), wet);
    film = wet * mix(0.8, 0.4, porous);
    let patches = 0.7 * grain(in.coords, vec2f(1.1, 3.5), f) + 0.3 * grain(in.coords, vec2f(0.4), f);
    let snow = sky_snowCover(in.weather.y, flatness, saturate(0.5 + 0.7 * patches), 1.0 - smoothstep(0.1, 0.5, f));
    albedo = mix(albedo, sky_SNOW, snow);
    gloss = mix(gloss, 0.7, snow);
    film *= 1.0 - snow;
    tilt *= 1.0 - snow;
    // Standing water in the dips of the surface.
    let level = mix(0.8, 0.2, saturate((wet - 0.6) * 2.5));
    let pool = smoothstep(level, level + 0.1, patches) * smoothstep(0.6, 0.8, wet) * smoothstep(0.985, 0.998, flatness)
      * (1.0 - smoothstep(30.0, 60.0, length(in.offset))) * (1.0 - snow);
    albedo *= 1.0 - 0.3 * pool;
    normal = normalize(mix(normal, up, pool));
    gloss = mix(gloss, 0.04, pool);
    film = mix(film, 1.0, pool);
    tilt *= 1.0 - pool;
  }
  if (any(tilt != vec2f(0.0))) { normal = normalize(normal + normalize(across) * tilt.x + normalize(along) * tilt.y); }
  return vec4f(shade_filmed(albedo, gloss, normal, in.offset, 1.0, 0.0, film) * alpha, alpha);
}
