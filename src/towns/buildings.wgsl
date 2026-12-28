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
  // kind 3 bits, hipped, ridge along the depth, chimney, -, wall material 2,
  // storeys 3, chimney along 3 and side, square 16; then the lot's seed.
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
  let eave = select(0.4, 0.2, kind == SHED);
  let tower = min(0.45 * w, 2.4);
  // A little proud of the church's front, which it would else flicker against.
  let towerZ = d - tower + 0.15;
  let towerTop = top + rise + 2.5;
  var out: Shape;
  out.exists = true;
  let n = side_of(face);
  let t = vec3f(n.z, 0.0, -n.x);

  if (part == WALL || part == TOWER) {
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
    out.at = turned(vec3f(end * ha, top + v * rise, u * hb), alongDepth);
    out.normal = turned(vec3f(end, 0.0, 0.0), alongDepth);
    out.uv = vec2f(u * hb, top + v * rise - floorAt);
    out.half = hb;
  } else if (part == GABLED || part == HIPPED) {
    out.exists = hipped == (part == HIPPED);
    let y = mix(top - eave * rise / hb, top + rise, v);
    let slope = length(vec2f(hb + eave, rise * (hb + eave) / hb));
    if (face < 2u) {
      let s = select(1.0, -1.0, face == 1u);
      let low = ha + select(0.25, eave, hipped);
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
  if (material == PLASTER) {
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
    }
  } else if (part == CHIMNEY) {
    albedo = BRICK * blocks(at, vec2f(0.22, 0.075), f);
    // Soot in the flue.
    if (face == 4u) { albedo = mix(vec3f(0.02), STONE, box(abs(u), 0.18, 0.3, f.x)); }
  } else {
    let material = (code >> 7u) & 3u;
    albedo = in.wallColour * wall_texture(material, at, f);
    rough = select(0.85, 0.7, material == BOARDS);
    // Darker under the eaves and at the foot, which see less of the sky.
    if (part == WALL) { open = 1.0 - 0.3 * smoothstep(wallHeight - 0.6, wallHeight, v); }

    let house = kind == HOUSE || kind == LARGE;
    if (house && part != GABLE) {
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
    if (part == WALL) {
      if (house) {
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
        let longSides = select(face < 2u, face >= 2u, (code & 16u) != 0u);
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
      let belfry = wallHeight + in.size.z + 2.5;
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
    let doorAt = select(half, (floor(0.5 * bays) + 0.5) * bay, doorBay);
    if (windows) {
      let width = min(widest, 0.55 * bay);
      let lo = 0.5 * (bay - width);
      let hi = lo + width;
      let end = 2.0 * half;
      let rows = courses * course;
      var clear = 1.0;
      if (doorBay) { clear = 1.0 - box(x, doorAt - 0.5 * bay, doorAt + 0.5 * bay, f.x) * box(v, -1.0, storey, f.y); }
      let gy = stripes(v, course, sill, head, f.y, 0.0, rows);
      let pane = stripes(x, bay, lo, hi, f.x, 0.0, end) * gy;
      let bar = stripes(x, bay, 0.5 * bay - 0.03, 0.5 * bay + 0.03, f.x, 0.0, end) * gy;
      let framed = stripes(x, bay, lo - 0.09, hi + 0.09, f.x, 0.0, end) * stripes(v, course, sill - 0.09, head + 0.09, f.y, 0.0, rows);
      let ledge = stripes(x, bay, lo - 0.14, hi + 0.14, f.x, 0.0, end) * stripes(v, course, sill - 0.19, sill - 0.09, f.y, 0.0, rows);
      glass = saturate(pane - bar) * clear;
      albedo = mix(albedo, TRIM, saturate(framed - pane + bar) * clear);
      albedo *= 1.0 - 0.55 * ledge * clear;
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
  }

  // Wet and snowed on as concrete is; what faces the ground stays dry.
  let up = normalize(frame.camUp * frame.camRadius + in.offset);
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
