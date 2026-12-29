// All buildings share one mesh, and have their shape from src/towns/shape.ts,
// which collision uses too: each of a vertex's numbers is a sum of four of the
// building's measures, so there is no second formula here.
@group(1) @binding(0) var<storage, read> squares: array<vec4f>;
// A building, packed by buildings.ts.
struct Instance {
  // From its square's origin to the foot of the plinth, under the middle.
  foot: vec3f,
  // Kind, roof and material, and in the upper half its square.
  code: u32,
  up: vec3f,
  seed: u32,
  front: vec3f,
  // Which groups of the mesh it has, a bit each.
  groups: u32,
  wallColour: u32,
  roofColour: u32,
  // `measures` of shape.ts.
  measures: array<f32, 22>,
}
@group(1) @binding(1) var<storage, read> instances: array<Instance>;
// `template` of shape.ts.
struct Vertex {
  @builtin(instance_index) instance: u32,
  // Weights of the position, normal, UV and half face.
  @location(0) x: vec4f,
  @location(1) y: vec4f,
  @location(2) z: vec4f,
  @location(3) nx: vec4f,
  @location(4) ny: vec4f,
  @location(5) nz: vec4f,
  @location(6) u: vec4f,
  @location(7) v: vec4f,
  @location(8) half: vec4f,
  // Which measures they weigh, a place in each byte.
  @location(9) places: vec4u,
  @location(10) morePlaces: vec4u,
  // The places of the half face, part * 8 + face, and the group.
  @location(11) last: vec3u,
}
// Places among the measures.
const FLOOR = 3u;
const TOP = 4u;
const RISE = 5u;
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


fn sum(i: u32, weights: vec4f, places: u32) -> f32 {
  return dot(weights, vec4f(instances[i].measures[places & 255u], instances[i].measures[(places >> 8u) & 255u],
    instances[i].measures[(places >> 16u) & 255u], instances[i].measures[places >> 24u]));
}

// A direction of the building's own axes, in the planet's.
fn orient(i: u32, p: vec3f) -> vec3f {
  let up = instances[i].up;
  let front = instances[i].front;
  return cross(up, front) * p.x + up * p.y + front * p.z;
}

fn has(v: Vertex) -> bool {
  return ((instances[v.instance].groups >> v.last.z) & 1u) != 0u;
}

// Metres from the foot along the building's own axes, and from the camera.
fn local_position(v: Vertex) -> vec3f {
  let i = v.instance;
  return vec3f(sum(i, v.x, v.places.x), sum(i, v.y, v.places.y), sum(i, v.z, v.places.z));
}

fn world_position(i: u32, local: vec3f) -> vec3f {
  return squares[instances[i].code >> 16u].xyz + instances[i].foot + orient(i, local);
}

//#shadow
@group(0) @binding(0) var<uniform> viewProj: mat4x4f;
@vertex
fn vs_shadow(v: Vertex) -> @builtin(position) vec4f {
  // Parts that a building has not shrink to nothing.
  if (!has(v)) { return vec4f(0.0); }
  return viewProj * vec4f(world_position(v.instance, local_position(v)), 1.0);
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
fn vs(v: Vertex) -> Varyings {
  var out: Varyings;
  if (!has(v)) { return out; }
  let i = v.instance;
  let local = local_position(v);
  let at = world_position(i, local);
  out.position = frame.viewProj * vec4f(at, 1.0);
  out.offset = at;
  out.normal = orient(i, vec3f(sum(i, v.nx, v.places.w), sum(i, v.ny, v.morePlaces.x), sum(i, v.nz, v.morePlaces.y)));
  out.uv = vec2f(sum(i, v.u, v.morePlaces.z), sum(i, v.v, v.morePlaces.w));
  let wall = instances[i].measures[TOP] - instances[i].measures[FLOOR];
  out.size = vec3f(sum(i, v.half, v.last.x), wall, instances[i].measures[RISE]);
  out.code = vec3u(instances[i].code, instances[i].seed, v.last.y);
  out.wallColour = unpack4x8unorm(instances[i].wallColour).rgb;
  out.roofColour = unpack4x8unorm(instances[i].roofColour).rgb;
  out.weather = sky_weather(at);
  out.height = local.y;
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
