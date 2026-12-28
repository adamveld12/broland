// Buildings of towns: one unit body per instance, stretched to the lot, whose
// walls are split into storeys and bays in the fragment shader. Everything is box
// filtered over the pixel's footprint, so that windows fade into the wall instead
// of shimmering.
//
// The file is cut in two at the marks below: the shadow module is the shape and
// the shadow stage; the scene module is the frame, Sky's lighting, the shape and
// the scene stages. Both bind their own group 0.

// Camera-relative origins of a town's squares.
@group(1) @binding(0) var<storage, read> squares: array<vec4f>;

// src/towns/types.ts, BUILDINGS.
const HOUSE = 0u;
const LARGE = 1u;
const BARN = 2u;
const SHED = 3u;
const CHURCH = 4u;
const ROW = 5u;
const BACK = 6u;
const INN = 7u;

const WALL = 0u;
const TOWER = 1u;
const GABLE = 2u;
const GABLED = 3u;
const HIPPED = 4u;
const CHIMNEY = 5u;
const SPIRE = 6u;

// A building, packed by buildings.ts.
struct Instance {
  // From its square's origin to the foot of the plinth, under the middle.
  @location(1) foot: vec3f,
  @location(2) up: vec4f,
  @location(3) front: vec4f,
  // Half width, half depth, floor above the foot, wall above the floor.
  @location(4) size: vec4f,
  @location(5) roof: f32,
  // kind 3 bits, hipped, ridge along the depth, chimney, jutting floors (row) or
  // tall tower (church), wall material 2, storeys 3, chimney along 3 and side,
  // square 16; then the lot's seed.
  @location(6) code: vec2u,
  @location(7) wallColour: vec4f,
  @location(8) roofColour: vec4f,
}

struct Shape {
  // x along the front, y up from the foot, z towards the front.
  at: vec3f,
  normal: vec3f,
  // Metres along the face from its middle, and above the floor or up the roof.
  uv: vec2f,
  // Half the length of the face.
  half: f32,
  exists: bool,
}

// From the roof's axes, a along the ridge and b across it.
fn turned(v: vec3f, alongDepth: bool) -> vec3f {
  return select(v, v.zyx, alongDepth);
}

// The outward normal of side `face` of a box: front, back, right, left.
fn side_of(face: u32) -> vec3f {
  var sides = array<vec3f, 4>(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 0.0, -1.0), vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0));
  return sides[face & 3u];
}

// `corner`: u in -1..1 along the face, v 0 at its foot and 1 at its top, part, face.
fn shape(i: Instance, corner: vec4f) -> Shape {
  let u = corner.x;
  let v = corner.y;
  let part = u32(corner.z);
  let face = u32(corner.w);
  let code = i.code.x;
  let kind = code & 7u;
  let hipped = (code & 8u) != 0u;
  let alongDepth = (code & 16u) != 0u;
  let w = i.size.x;
  let d = i.size.y;
  let floorAt = i.size.z;
  let top = floorAt + i.size.w;
  let rise = i.roof;
  let ha = select(w, d, alongDepth);
  let hb = select(d, w, alongDepth);
  let extra = (code & 64u) != 0u;
  // How far the upper floors of a row house stand out over the street.
  let jut = select(0.0, 0.25, extra && kind == ROW);
  var eave = select(0.4, 0.2, kind == SHED || kind == BACK);
  // Past the gable ends.
  var verge = 0.25;
  if (kind == ROW) {
    // Little at the sides, so that neighbours do not run into each other.
    eave = select(0.4, 0.05, alongDepth);
    verge = select(0.05, 0.15 + jut, alongDepth);
  }
  if (kind == INN) { eave = 0.25; }
  let tower = min(0.45 * w, 2.4);
  // A little proud of the church's front, which it would else flicker against.
  let towerZ = d - tower + 0.15;
  let towerTop = top + rise + select(2.5, 8.0, extra);
  var out: Shape;
  out.exists = true;
  let n = side_of(face);
  let t = vec3f(n.z, 0.0, -n.x);

  if (part == TOWER && kind == ROW) {
    // The church's tower box serves as the jutting floors: front, the underside
    // in place of the hidden back, and the two cheeks.
    out.exists = extra;
    let low = floorAt + i.size.w / f32((code >> 9u) & 7u);
    // Under a ridge along the street the roof comes down over the front.
    let drop = select(rise / d, 0.0, alongDepth);
    out.normal = n;
    out.half = w;
    if (face == 0u) {
      let y = mix(low, top - jut * drop, v);
      out.at = vec3f(u * w, y, d + jut);
      out.uv = vec2f(u * w, y - floorAt);
    } else if (face == 1u) {
      out.at = vec3f(u * w, low, d + jut * v);
      out.normal = vec3f(0.0, -1.0, 0.0);
      out.uv = vec2f(u * w, low - floorAt);
    } else {
      let z = d + 0.5 * jut * (1.0 - u * n.x);
      let y = mix(low, top - (z - d) * drop, v);
      out.at = vec3f(n.x * w, y, z);
      out.uv = vec2f(u * 0.5 * jut, y - floorAt);
      out.half = 0.5 * jut;
    }
  } else if (part == WALL || part == TOWER) {
    let isTower = part == TOWER;
    out.exists = !isTower || kind == CHURCH;
    let half = select(select(d, w, face < 2u), tower, isTower);
    let depth = select(select(w, d, face < 2u), tower, isTower);
    let height = select(top, towerTop, isTower);
    out.at = n * depth + t * (u * half) + vec3f(0.0, v * height, select(0.0, towerZ, isTower));
    out.normal = n;
    out.uv = vec2f(u * half, v * height - floorAt);
    out.half = half;
  } else if (part == GABLE) {
    out.exists = !hipped;
    let end = select(1.0, -1.0, face == 1u);
    let out_front = select(0.0, jut, face == 0u && alongDepth);
    out.at = turned(vec3f(end * ha + out_front, top + v * rise, u * hb), alongDepth);
    out.normal = turned(vec3f(end, 0.0, 0.0), alongDepth);
    out.uv = vec2f(u * hb, top + v * rise - floorAt);
    out.half = hb;
  } else if (part == GABLED || part == HIPPED) {
    out.exists = hipped == (part == HIPPED);
    let y = mix(top - eave * rise / hb, top + rise, v);
    let slope = length(vec2f(hb + eave, rise * (hb + eave) / hb));
    if (face < 2u) {
      let s = select(1.0, -1.0, face == 1u);
      let low = ha + select(verge, eave, hipped);
      let high = select(low, ha - hb, hipped);
      let a = u * mix(low, high, v);
      out.at = turned(vec3f(a, y, s * (hb + eave) * (1.0 - v)), alongDepth);
      out.normal = turned(normalize(vec3f(0.0, hb, s * rise)), alongDepth);
      out.uv = vec2f(a, v * slope);
    } else {
      // The hips; a gabled roof has no third and fourth face.
      let s = select(1.0, -1.0, face == 3u);
      let b = u * (hb + eave) * (1.0 - v);
      out.at = turned(vec3f(s * mix(ha + eave, ha - hb, v), y, b), alongDepth);
      out.normal = turned(normalize(vec3f(s * rise, hb, 0.0)), alongDepth);
      out.uv = vec2f(b, v * slope);
    }
    out.half = ha;
  } else if (part == CHIMNEY) {
    out.exists = (code & 32u) != 0u;
    let along = f32((code >> 12u) & 7u) / 3.5 - 1.0;
    let across = select(1.0, -1.0, (code & 0x8000u) != 0u);
    let reach = max(select(ha - 0.7, ha - hb, hipped), 0.0);
    let centre = turned(vec3f(along * reach, 0.0, across * 0.3 * hb), alongDepth);
    let height = rise + 0.7;
    if (face == 4u) {
      out.at = centre + vec3f(u * 0.3, top + height, (2.0 * v - 1.0) * 0.3);
      out.normal = vec3f(0.0, 1.0, 0.0);
    } else {
      out.at = centre + n * 0.3 + t * (u * 0.3) + vec3f(0.0, top + v * height, 0.0);
      out.normal = n;
    }
    out.uv = vec2f(u * 0.3, top + v * height - floorAt);
    out.half = 0.3;
  } else {
    out.exists = kind == CHURCH;
    let base = tower + 0.2;
    let height = 4.0 * tower;
    out.at = (n * base + t * (u * base)) * (1.0 - v) + vec3f(0.0, towerTop + v * height, towerZ);
    out.normal = normalize(n * height + vec3f(0.0, base, 0.0));
    out.uv = vec2f(u * base * (1.0 - v), v * length(vec2f(base, height)));
    out.half = base;
  }
  return out;
}

struct Placed {
  // Camera-relative.
  at: vec3f,
  normal: vec3f,
}

fn placed(i: Instance, s: Shape) -> Placed {
  let up = normalize(i.up.xyz);
  let front = normalize(i.front.xyz - up * dot(i.front.xyz, up));
  let right = cross(up, front);
  let axes = mat3x3f(right, up, front);
  return Placed(squares[i.code.x >> 16u].xyz + i.foot + axes * s.at, axes * s.normal);
}

//#shadow

@group(0) @binding(0) var<uniform> viewProj: mat4x4f;

@vertex
fn vs_shadow(i: Instance, @location(0) corner: vec4f) -> @builtin(position) vec4f {
  let s = shape(i, corner);
  // All corners of a part the building lacks fall on one point.
  if (!s.exists) { return vec4f(0.0); }
  return viewProj * vec4f(placed(i, s).at, 1.0);
}

//#scene

// src/towns/types.ts, Wall.
const BOARDS = 0u;
const PLASTER = 1u;
const MASONRY = 2u;
const TIMBER = 3u;

// Dark oak of timber frames.
const OAK = vec3f(0.045, 0.03, 0.02);
const TRIM = vec3f(0.66, 0.64, 0.58);
const WOOD = vec3f(0.12, 0.085, 0.055);
const STONE = vec3f(0.24, 0.23, 0.21);
const BRICK = vec3f(0.23, 0.09, 0.055);
const GLASS = vec3f(0.02, 0.025, 0.03);

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  // Half the face, wall height, roof height.
  @location(3) @interpolate(flat) size: vec3f,
  // The instance's code, its seed, and part * 8 + face.
  @location(4) @interpolate(flat) code: vec3u,
  @location(5) @interpolate(flat) wallColour: vec3f,
  @location(6) @interpolate(flat) roofColour: vec3f,
  // Wetness and cm of fresh snow.
  @location(7) weather: vec2f,
  // Metres above the foot of the plinth.
  @location(8) height: f32,
}

@vertex
fn vs(i: Instance, @location(0) corner: vec4f) -> Varyings {
  let s = shape(i, corner);
  var out: Varyings;
  if (!s.exists) { return out; }
  let p = placed(i, s);
  out.position = frame.viewProj * vec4f(p.at, 1.0);
  out.offset = p.at;
  out.normal = p.normal;
  out.uv = s.uv;
  out.size = vec3f(s.half, i.size.w, i.roof);
  out.code = vec3u(i.code, u32(corner.z) * 8u + u32(corner.w));
  out.wallColour = i.wallColour.rgb;
  out.roofColour = i.roofColour.rgb;
  out.weather = sky_weather(p.at);
  out.height = s.at.y;
  return out;
}

fn hash(p: vec2f) -> f32 {
  var h = (bitcast<u32>(i32(p.x)) * 0x8da6b343u) ^ (bitcast<u32>(i32(p.y)) * 0xd8163841u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32(h >> 8u) / 16777216.0;
}

// A number in [0, 1) of a building, another for every `k`.
fn chance(seed: u32, k: f32) -> f32 {
  return hash(vec2f(f32(seed >> 13u), k));
}

// The painted wood of shop fronts and shutters.
fn paint(seed: u32) -> vec3f {
  var paints = array<vec3f, 4>(vec3f(0.05, 0.11, 0.07), vec3f(0.22, 0.035, 0.025), vec3f(0.04, 0.08, 0.17), vec3f(0.35, 0.2, 0.04));
  return paints[u32(chance(seed, 7.0) * 4.0)];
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

// The share of a footprint `f` wide around x that lo to hi covers.
fn box(x: f32, lo: f32, hi: f32, f: f32) -> f32 {
  return saturate((min(x + 0.5 * f, hi) - max(x - 0.5 * f, lo)) / f);
}

fn stripe_sum(x: f32, period: f32, lo: f32, hi: f32) -> f32 {
  let k = floor(x / period);
  return k * (hi - lo) + clamp(x - k * period - lo, 0.0, hi - lo);
}

// The same for lo to hi of every period between `first` and `last`, going over to
// the mean as the period shrinks to the footprint.
fn stripes(x: f32, period: f32, lo: f32, hi: f32, f: f32, first: f32, last: f32) -> f32 {
  let a = clamp(x - 0.5 * f, first, last);
  let b = clamp(x + 0.5 * f, first, last);
  let exact = (stripe_sum(b, period, lo, hi) - stripe_sum(a, period, lo, hi)) / f;
  let mean = (b - a) / f * (hi - lo) / period;
  return mix(exact, mean, smoothstep(0.4, 1.0, f / period));
}

fn lines(x: f32, period: f32, width: f32, f: f32) -> f32 {
  return stripes(x, period, 0.0, width, f, -1e4, 1e4);
}

// Blocks of stone or brick `size` metres, every other course set over by half. Mean near 1.
fn blocks(p: vec2f, size: vec2f, f: vec2f) -> f32 {
  let course = floor(p.y / size.y);
  let x = p.x + 0.5 * size.x * (course - 2.0 * floor(0.5 * course));
  let joint = saturate(lines(p.y, size.y, 0.02, f.y) + lines(x, size.x, 0.02, f.x));
  let tint = (hash(vec2f(floor(x / size.x), course)) - 0.5) * (1.0 - smoothstep(0.25, 0.7, max(f.x / size.x, f.y / size.y)));
  return 1.05 * (1.0 + 0.35 * tint) * (1.0 - 0.4 * joint);
}

fn wall_texture(material: u32, p: vec2f, f: vec2f) -> f32 {
  let fm = sqrt(f.x * f.y);
  if (material == BOARDS) {
    let tint = (hash(vec2f(floor(p.y / 0.18), 7.0)) - 0.5) * (1.0 - smoothstep(0.25, 0.7, f.y / 0.18));
    return 1.04 * (1.0 + 0.16 * tint + 0.1 * grain(p, vec2f(1.2, 0.04), fm)) * (1.0 - 0.4 * lines(p.y, 0.18, 0.022, f.y));
  }
  if (material == PLASTER || material == TIMBER) {
    return 1.0 + 0.07 * grain(p, vec2f(0.7), fm) + 0.05 * grain(p, vec2f(0.07), fm);
  }
  return blocks(p, vec2f(0.5, 0.25), f) * (1.0 + 0.12 * grain(p, vec2f(0.09), fm));
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  // Derivatives first, in uniform control flow.
  let f = max(fwidth(in.uv), vec2f(1e-3));
  let fm = sqrt(f.x * f.y);
  let code = in.code.x;
  let kind = code & 7u;
  let part = in.code.z >> 3u;
  let face = in.code.z & 7u;
  let half = in.size.x;
  let wallHeight = in.size.y;
  let u = in.uv.x;
  let v = in.uv.y;
  // Metres along the face from its left end, and shifted so that no two buildings have the same grain.
  let x = u + half;
  let at = in.uv + vec2f(f32(in.code.y & 1023u), 0.0);
  let toEye = -normalize(in.offset);
  var n = normalize(in.normal);
  var albedo: vec3f;
  var rough = 0.85;
  var open = 1.0;
  var glass = 0.0;
  let seed = in.code.y;
  let up = normalize(frame.camUp * frame.camRadius + in.offset);

  if (part == GABLED || part == HIPPED || part == SPIRE) {
    if (dot(n, toEye) < 0.0) {
      // Seen from below, the eaves.
      n = -n;
      albedo = WOOD * (1.0 + 0.2 * grain(at, vec2f(0.15, 2.0), fm));
      open = 0.45;
    } else {
      let row = floor(v / 0.34);
      let tile = at.x + 0.13 * (row - 2.0 * floor(0.5 * row));
      let tint = (hash(vec2f(floor(tile / 0.26), row)) - 0.5) * (1.0 - smoothstep(0.25, 0.7, max(f.x / 0.26, f.y / 0.34)));
      albedo = in.roofColour * 1.12 * (1.0 + 0.35 * tint + 0.12 * grain(at, vec2f(1.6), fm))
        * (1.0 - 0.45 * lines(v, 0.34, 0.05, f.y)) * (1.0 - 0.25 * lines(tile, 0.26, 0.025, f.x));
      rough = 0.7;
      // Dormers on the long slopes of the inn and of many rows with the ridge along the street.
      let dormered = kind == INN || (kind == ROW && (code & 16u) == 0u && chance(seed, 1.0) < 0.65);
      if (dormered && part != SPIRE && face < 2u) {
        // Clear of the hips.
        let span = select(half - 0.3, 0.55 * half, part == HIPPED);
        let apart = 2.0 * span / max(floor(2.0 * span / 3.2 + 0.5), 1.0);
        // Metres from the middle of the nearest dormer.
        let off = abs(fract((u + span) / apart) - 0.5) * apart;
        let within = box(u, -span, span, f.x) * (1.0 - smoothstep(0.2, 0.6, fm));
        let under = box(off, -1.0, 0.72, f.x) * box(v, 0.75, 1.05, f.y) * within;
        let front = box(off, -1.0, 0.55, f.x) * box(v, 1.05, 2.2, f.y) * within;
        let cap = box(off, -1.0, 0.75 * (1.0 - saturate((v - 2.2) / 0.45)), f.x) * box(v, 2.2, 2.65, f.y) * within;
        let pane = box(off, -1.0, 0.38, f.x) * box(v, 1.2, 2.05, f.y) * within;
        albedo *= 1.0 - 0.5 * under;
        albedo = mix(albedo, in.roofColour * 0.7, cap);
        albedo = mix(albedo, mix(in.wallColour, TRIM, 0.35), front);
        glass = pane * (1.0 - box(off, -1.0, 0.04, f.x));
        // Its front stands upright, whatever the slope.
        n = normalize(mix(n, normalize(n - up * dot(n, up)), front));
      }
    }
  } else if (part == CHIMNEY) {
    albedo = BRICK * blocks(at, vec2f(0.22, 0.075), f);
    // Soot in the flue.
    if (face == 4u) { albedo = mix(vec3f(0.02), STONE, box(abs(u), 0.18, 0.3, f.x)); }
  } else {
    let material = (code >> 7u) & 3u;
    albedo = in.wallColour * wall_texture(material, at, f);
    rough = select(0.85, 0.7, material == BOARDS);
    // Upper floors that jut out are wall like the rest.
    let jettied = part == TOWER && kind == ROW;
    let walled = part == WALL || jettied;
    // Darker under the eaves and at the foot, which see less of the sky.
    if (walled) { open = 1.0 - 0.3 * smoothstep(wallHeight - 0.6, wallHeight, v); }

    let house = kind == HOUSE || kind == LARGE;
    // The houses of an old town that face its streets.
    let town = kind == ROW || kind == INN;
    if (material == MASONRY && (town || kind == BACK)) {
      // Courses of varied tone.
      albedo *= 1.0 + 0.2 * grain(at, vec2f(1.4, 0.25), fm);
    }
    if (house && part != GABLE && material != TIMBER) {
      // Corner boards.
      albedo = mix(albedo, TRIM, box(abs(u), half - 0.12, half + 1.0, f.x));
    }

    let storeys = f32((code >> 9u) & 7u);
    let storey = wallHeight / storeys;
    var windows = false;
    var bayWanted = 2.4;
    var widest = 1.1;
    var sill = 0.32 * storey;
    var head = sill + min(1.35, 0.48 * storey);
    var courses = storeys;
    var course = storey;
    var doorHalf = 0.0;
    var doorHeight = 0.0;
    // Which bay the door is in, or none.
    var doorBay = false;
    if (walled) {
      if (town || kind == BACK) {
        // Side walls of a row are shared with the neighbours.
        windows = kind == INN || face == 0u || face == select(1u, 2u, kind == BACK);
        if (kind == ROW) {
          bayWanted = mix(1.8, 2.8, chance(seed, 2.0));
          widest = 1.05;
          sill = mix(0.28, 0.36, chance(seed, 3.0)) * storey;
          head = sill + min(1.45, mix(0.42, 0.56, chance(seed, 10.0)) * storey);
        } else if (kind == INN) {
          bayWanted = 2.6;
          widest = 1.35;
          sill = 0.26 * storey;
          head = sill + min(1.7, 0.56 * storey);
        } else {
          bayWanted = 3.4;
          widest = 0.75;
          sill = 0.38 * storey;
          head = sill + 0.35 * storey;
        }
        if (face == 0u) {
          doorHalf = 0.5;
          doorHeight = min(2.15, 0.85 * storey);
          doorBay = true;
        }
      } else if (house) {
        windows = true;
        if (face == 0u) {
          doorHalf = 0.5;
          doorHeight = min(2.15, 0.85 * storey);
          doorBay = true;
        }
      } else if (kind == CHURCH) {
        windows = face != 0u;
        bayWanted = 3.6;
        widest = 0.8;
        sill = 0.24 * wallHeight;
        head = 0.82 * wallHeight;
      } else if (kind == BARN) {
        // None on the long sides; the front has the great door.
        let longSides = (face < 2u) != ((code & 16u) != 0u);
        windows = face != 0u && !longSides;
        widest = 0.7;
        sill = 0.4 * wallHeight;
        head = sill + 0.6;
        if (face == 0u) {
          doorHalf = min(2.0, 0.6 * half);
          doorHeight = min(3.6, 0.85 * wallHeight);
        }
      } else {
        windows = face == 2u;
        widest = 0.7;
        if (face == 0u) {
          doorHalf = 0.45;
          doorHeight = min(1.9, 0.85 * wallHeight);
        }
      }
    } else if (part == TOWER) {
      // The openings of the belfry.
      let belfry = wallHeight + in.size.z + select(2.5, 8.0, (code & 64u) != 0u);
      windows = v > wallHeight;
      bayWanted = 2.0 * half;
      widest = 0.8;
      course = belfry;
      courses = 1.0;
      sill = belfry - 2.1;
      head = belfry - 0.6;
      if (face == 0u) {
        doorHalf = 0.8;
        doorHeight = min(2.7, 0.8 * wallHeight);
      }
    }

    let bays = max(floor(2.0 * half / bayWanted + 0.5), 1.0);
    let bay = 2.0 * half / bays;
    // A row house has its door in any bay, others in the middle one.
    let doorIn = select(0.5, chance(seed, 4.0), kind == ROW);
    let doorAt = select(half, (floor(doorIn * bays) + 0.5) * bay, doorBay);
    let shop = walled && face == 0u && (kind == INN || (kind == ROW && chance(seed, 5.0) < 0.3));

    if (material == TIMBER) {
      // Posts at the corners and between the windows, a rail at every floor, and
      // braces in some panels, under the window where there is one.
      let panel = floor(vec2f(x / bay, v / storey));
      let px = x - panel.x * bay;
      let py = v - panel.y * storey;
      let lot = hash(panel + vec2f(f32(seed & 0xffffu), f32(seed >> 16u)));
      let reach = select(storey, sill, windows);
      let slant = reach / bay;
      let one = abs(py - px * slant);
      let other = abs(py - (bay - px) * slant);
      let away = select(select(one, other, lot < 0.2), min(one, other), lot < 0.08) / sqrt(1.0 + slant * slant);
      let brace = mix(box(away, -0.09, 0.09, fm) * box(py, -1.0, reach, f.y) * step(lot, 0.4), 0.06, smoothstep(0.15, 0.5, fm));
      let posts = max(lines(x + 0.1, bay, 0.2, f.x), box(abs(u), half - 0.22, half + 1.0, f.x));
      let timbers = 1.0 - (1.0 - posts) * (1.0 - lines(v + 0.1, storey, 0.2, f.y)) * (1.0 - brace);
      albedo = mix(albedo, OAK * (1.0 + 0.2 * grain(at, vec2f(0.15), fm)), timbers);
      // The ground floor of some is of stone or plastered over.
      let footing = chance(seed, 8.0);
      if (footing < 0.45) {
        var below = vec3f(0.6, 0.56, 0.46) * wall_texture(PLASTER, at, f);
        if (footing < 0.22) { below = STONE * 1.4 * wall_texture(MASONRY, at, f); }
        albedo = mix(albedo, below, box(v, -100.0, storey - 0.1, f.y));
      }
    }

    // Plaster has light surrounds, stone has stone ones.
    var trim = TRIM;
    var rim = 0.09;
    if (town && material == PLASTER) {
      trim = mix(in.wallColour, vec3f(0.8, 0.77, 0.68), 0.65);
      rim = 0.16;
      if (walled) {
        // A cornice under the eaves and a string course over the ground floor, each with its shadow.
        albedo = mix(albedo, trim, saturate(box(v, wallHeight - 0.28, wallHeight, f.y) + box(v, storey - 0.08, storey + 0.1, f.y)));
        albedo *= 1.0 - 0.4 * saturate(box(v, wallHeight - 0.36, wallHeight - 0.28, f.y) + box(v, storey - 0.15, storey - 0.08, f.y));
      }
    } else if (town && material == MASONRY) {
      trim = STONE * 1.7;
    }

    if (windows) {
      let width = min(widest, 0.55 * bay);
      let lo = 0.5 * (bay - width);
      let hi = lo + width;
      let end = 2.0 * half;
      let rows = courses * course;
      // A shop's ground floor has windows of its own.
      let bottom = select(0.0, course, shop);
      var clear = 1.0;
      if (doorBay) { clear = 1.0 - box(x, doorAt - 0.5 * bay, doorAt + 0.5 * bay, f.x) * box(v, -1.0, storey, f.y); }
      let gy = stripes(v, course, sill, head, f.y, bottom, rows);
      let pane = stripes(x, bay, lo, hi, f.x, 0.0, end) * gy;
      let bar = stripes(x, bay, 0.5 * bay - 0.03, 0.5 * bay + 0.03, f.x, 0.0, end) * gy;
      let framed = stripes(x, bay, lo - rim, hi + rim, f.x, 0.0, end) * stripes(v, course, sill - rim, head + rim, f.y, bottom, rows);
      let ledge = stripes(x, bay, lo - rim - 0.05, hi + rim + 0.05, f.x, 0.0, end) * stripes(v, course, sill - rim - 0.1, sill - rim, f.y, bottom, rows);
      if (town && material == PLASTER && chance(seed, 6.0) < 0.45) {
        let leaf = max(min(0.5 * width, lo - rim - 0.03), 0.0);
        let leaves = (stripes(x, bay, lo - rim - leaf, lo - rim, f.x, 0.0, end) + stripes(x, bay, hi + rim, hi + rim + leaf, f.x, 0.0, end)) * gy;
        albedo = mix(albedo, paint(seed) * (1.0 - 0.35 * lines(v, 0.09, 0.02, f.y)), saturate(leaves) * clear);
      }
      if (town && material == MASONRY) {
        let lintel = stripes(x, bay, lo - 0.2, hi + 0.2, f.x, 0.0, end) * stripes(v, course, head + rim, head + 0.3, f.y, bottom, rows);
        albedo = mix(albedo, trim, lintel * clear);
      }
      glass = saturate(pane - bar) * clear;
      albedo = mix(albedo, trim, saturate(framed - pane + bar) * clear);
      albedo *= 1.0 - 0.55 * ledge * clear;
    }
    if (shop) {
      let width = min(0.78 * bay, 2.2);
      let lo = 0.5 * (bay - width);
      let lintel = min(2.25, 0.82 * storey);
      let beside = 1.0 - box(x, doorAt - 0.5 * bay, doorAt + 0.5 * bay, f.x);
      let pane = stripes(x, bay, lo, lo + width, f.x, 0.0, 2.0 * half) * box(v, 0.6, lintel, f.y) * beside;
      let framed = stripes(x, bay, lo - 0.08, lo + width + 0.08, f.x, 0.0, 2.0 * half) * box(v, 0.52, lintel + 0.08, f.y) * beside;
      let bar = lines(x, 0.6, 0.04, f.x) * pane;
      albedo = mix(albedo, paint(seed) * 0.5, saturate(framed - pane + bar));
      albedo = mix(albedo, paint(seed), box(v, lintel + 0.1, lintel + 0.4, f.y));
      glass = max(glass, saturate(pane - bar));
    }
    // A window in the gable that looks on the street.
    if (part == GABLE && town && face == 0u && (code & 16u) != 0u && in.size.z > 2.5) {
      let framed = box(u, -0.5, 0.5, f.x) * box(v, wallHeight + 0.4, wallHeight + 1.6, f.y);
      let pane = box(u, -0.4, 0.4, f.x) * box(v, wallHeight + 0.5, wallHeight + 1.5, f.y) * (1.0 - box(u, -0.03, 0.03, f.x));
      albedo = mix(albedo, trim, framed);
      glass = pane;
    }
    if (doorHalf > 0.0) {
      let across = x - doorAt;
      let door = box(across, -doorHalf, doorHalf, f.x) * box(v, 0.0, doorHeight, f.y);
      let casing = box(across, -doorHalf - 0.1, doorHalf + 0.1, f.x) * box(v, 0.0, doorHeight + 0.1, f.y);
      let planks = WOOD * (0.7 + 0.8 * f32((in.code.y >> 10u) & 7u) / 7.0) * (1.0 - 0.45 * lines(across, 0.16, 0.012, f.x));
      albedo = mix(albedo, TRIM, saturate(casing - door));
      albedo = mix(albedo, planks, door);
      glass *= 1.0 - casing;
    }

    // The plinth.
    let plinth = box(v, -100.0, 0.0, f.y);
    albedo = mix(albedo, STONE * blocks(at, vec2f(0.6, 0.28), f), plinth);
    rough = mix(rough, 0.9, plinth);
    glass *= 1.0 - plinth;
    open *= mix(0.6, 1.0, smoothstep(0.0, 1.5, in.height));
    if (jettied && face == 1u) {
      // The underside of the jutting floors.
      albedo = OAK;
      glass = 0.0;
      open = 0.45;
    }
  }

  // Wet and snowed on as concrete is; what faces the ground stays dry.
  let flatness = dot(n, up);
  let wet = in.weather.x * saturate(1.0 + flatness);
  var film = 0.0;
  if (wet > 0.001 || in.weather.y > 0.05) {
    albedo = sky_wetAlbedo(albedo, wet, 0.5);
    let flat = smoothstep(0.55, 0.9, flatness);
    rough = mix(rough, 0.4, wet * flat);
    film = wet * 0.4 * flat;
    let patches = 0.7 * grain(at, vec2f(1.1, 2.0), fm) + 0.3 * grain(at, vec2f(0.4), fm);
    let snow = sky_snowCover(in.weather.y, flatness, saturate(0.5 + 0.7 * patches), 1.0 - smoothstep(0.1, 0.5, fm))
      * step(0.05, in.weather.y);
    albedo = mix(albedo, sky_SNOW, snow);
    film *= 1.0 - snow;
  }

  albedo = mix(albedo, GLASS, glass);
  rough = mix(rough, 0.12, glass);
  // Looked up a little towards the sun, so that thin roofs do not blotch themselves.
  let light = sky_lightLifted(in.offset, 0.3);
  var colour = shade_lit(light, albedo, rough, n, in.offset, open, film);
  if (glass > 0.002) {
    // The sky in the pane, more of it at a slant.
    let fresnel = 0.05 + 0.95 * pow(1.0 - saturate(dot(n, toEye)), 5.0);
    colour += sky_mirrored(reflect(-toEye, n), light, in.offset, 0.05) * (fresnel * glass);
  }
  return vec4f(colour, 1.0);
}
