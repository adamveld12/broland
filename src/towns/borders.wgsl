// Fences and hedges of towns: pieces with both ends on the ground, so that a line
// follows the slope without steps. A hedge is bulged by noise of the position
// along its line, so that one piece ends where the next begins.
//
// The file is cut in two at the marks below: the shadow module is the shape and
// the shadow stage; the scene module is the frame, Sky's lighting, the shape and
// the scene stages. Both bind their own group 0.

// Camera-relative origins of a town's squares.
@group(1) @binding(0) var<storage, read> squares: array<vec4f>;

// The types of borders.ts.
const RAIL_FENCE = 0u;
const PICKET_FENCE = 1u;
const HEDGEROW = 2u;
const BUSH = 3u;

// The parts of the unit mesh in borders.ts.
const POST = 0u;
const END_POST = 1u;
const RAIL = 2u;
const PICKET = 3u;
const BODY = 4u;
const CAP = 5u;
const CROWN = 6u;
const TRUNK = 7u;

// As in borders.ts.
const FENCE_REACH = 1200.0;
const HEDGE_REACH = 5000.0;

// A piece of a line, or a bush in it, packed by borders.ts.
struct Instance {
  // From its square's origin to the two ends on the ground. A bush stands on `a`
  // and `b` only says which way the line runs.
  @location(2) a: vec3f,
  @location(3) b: vec3f,
  @location(4) up: vec4f,
  // Metres along the line of `a`.
  @location(5) along: f32,
  // type 2 bits, closed at `a`, closed at `b`, low, -, square 16; then a seed,
  // the line's for its pieces.
  @location(6) code: vec2u,
}

struct Shape {
  // Camera-relative.
  at: vec3f,
  normal: vec3f,
  // Metres for the texture: along the line, up from the ground, across.
  local: vec3f,
  // Metres above the ground.
  height: f32,
  // Share of the sky in sight.
  open: f32,
  exists: bool,
}

fn leaf_lattice(p: vec3i) -> vec4f {
  var h = (bitcast<u32>(p.x) * 0x8da6b343u) ^ (bitcast<u32>(p.y) * 0xd8163841u) ^ (bitcast<u32>(p.z) * 0xcb1ab31fu);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 13u)) * 0x297a2d39u;
  return unpack4x8unorm(h ^ (h >> 16u));
}

// Four value noises in [-1, 1] on cells of 1.
fn leaf_noise(p: vec3f) -> vec4f {
  let low = floor(p);
  let t = p - low;
  let u = t * t * (3.0 - 2.0 * t);
  let c = vec3i(low);
  let front = mix(mix(leaf_lattice(c), leaf_lattice(c + vec3i(1, 0, 0)), u.x), mix(leaf_lattice(c + vec3i(0, 1, 0)), leaf_lattice(c + vec3i(1, 1, 0)), u.x), u.y);
  let back = mix(mix(leaf_lattice(c + vec3i(0, 0, 1)), leaf_lattice(c + vec3i(1, 0, 1)), u.x), mix(leaf_lattice(c + vec3i(0, 1, 1)), leaf_lattice(c + vec3i(1, 1, 1)), u.x), u.y);
  return 2.0 * mix(front, back, u.z) - 1.0;
}

// Six in ten of the bushes of borders.ts are small trees.
fn is_tree(code: u32) -> bool {
  return ((code >> 20u) & 1023u) < 614u;
}

// 1 up to four fifths of `reach`, 0 at it: what is further shrinks into the ground.
fn kept(p: vec3f, reach: f32) -> f32 {
  return saturate((reach - length(p)) / (0.2 * reach));
}

// `corner`: a place in the part and the part, see unitMesh in borders.ts.
// `face`: the normal of a fence's face, and metres along from the middle of a picket.
fn shape(i: Instance, corner: vec4f, face: vec4f) -> Shape {
  let part = u32(corner.w);
  let up = normalize(i.up.xyz);
  let d = i.b - i.a;
  let run = d - up * dot(d, up);
  let len = length(run);
  let tangent = run / len;
  let side = cross(up, tangent);
  let axes = mat3x3f(tangent, up, side);
  let origin = squares[i.code.x >> 16u].xyz;
  let closedA = (i.code.x & 4u) != 0u;
  let closedB = (i.code.x & 8u) != 0u;
  var out: Shape;
  out.exists = true;

  if (part <= PICKET) {
    var t = corner.x;
    var x = 0.0;
    if (part == POST) {
      t = 0.0;
      x = corner.x;
    } else if (part == END_POST) {
      t = 1.0;
      x = corner.x;
      out.exists = closedB;
    } else if (part == PICKET) {
      x = face.w;
    }
    let base = origin + i.a + d * t;
    out.at = base + axes * vec3f(x, corner.y, corner.z) * kept(base, FENCE_REACH);
    out.normal = axes * face.xyz;
    out.local = vec3f(i.along + t * len + x, corner.y, corner.z);
    out.height = corner.y;
    out.open = mix(0.6, 1.0, smoothstep(0.0, 0.7, corner.y));
  } else if (part == BODY || part == CAP) {
    // x along the piece, y from one foot over the top to the other, z 0 at the
    // middle of an end's cap.
    let t = corner.x;
    let q = corner.y;
    let low = (i.code.x & 16u) != 0u;
    let tall = select(1.3, 0.9, low);
    let half = select(0.55, 0.45, low);
    let s = i.along + t * len + f32(i.code.y & 1023u) * 7.31;
    let lump = leaf_noise(vec3f(s / 0.9, q * 3.5, 0.5));
    let swell = leaf_noise(vec3f(s / 2.7, 7.5, 0.5));
    let atA = t < 0.001;
    let atB = t > 0.999;
    let ended = (atA && closedA) || (atB && closedB);
    let taper = select(1.0, 0.8, ended);
    let angle = 3.14159265 * q;
    let c = cos(angle);
    let rise = max(sin(angle), 0.0);
    let wobble = 0.12 * swell.y;
    var across = wobble;
    var height = -0.25;
    if (corner.z > 0.5) {
      across -= sign(c) * pow(max(abs(c), 1e-4), 0.6) * half * (1.0 + 0.3 * lump.x) * taper;
      height = pow(max(rise, 1e-4), 0.6) * tall * (1.0 + 0.18 * swell.x + 0.14 * lump.y) * taper - 0.25 * (1.0 - rise);
    }
    if (part == CAP) {
      let end = select(-1.0, 1.0, t > 0.5);
      out.exists = select(closedA, closedB, t > 0.5);
      out.normal = tangent * end;
    } else {
      out.normal = normalize(up * (rise * half) - side * (c * tall));
    }
    let base = origin + i.a + d * t;
    out.at = base + (side * across + up * height) * kept(base, HEDGE_REACH);
    out.local = vec3f(s, height, across);
    out.height = height;
    out.open = mix(0.7, 1.0, smoothstep(0.0, tall, height)) * (1.0 + 0.25 * min(lump.x, 0.0));
  } else {
    let seed = f32(i.code.y & 1023u);
    let size = f32((i.code.y >> 10u) & 1023u) / 1023.0;
    let broad = fract(seed * 0.618);
    // A small tree, its trunk bare for a third of it, or a bush.
    let tree = is_tree(i.code.y);
    let tall = select(2.5 + size, 5.0 + 3.0 * size, tree);
    let wide = select(tall * (0.3 + 0.1 * broad), 1.75 + broad, tree);
    let deep = select(0.42, 0.34, tree) * tall;
    let middle = tall - deep;
    var at: vec3f;
    if (part == CROWN) {
      // A point of the unit ball.
      let dir = corner.xyz;
      let at0 = dir * 2.2 + seed * vec3f(0.31, 0.17, 0.53);
      let lump = 1.0 + 0.25 * leaf_noise(at0).x + 0.18 * leaf_noise(at0 * 2.1).y;
      let radii = vec3f(wide, deep, wide);
      at = vec3f(0.0, middle, 0.0) + dir * radii * lump;
      out.normal = axes * normalize(dir / radii);
      out.open = mix(0.65, 1.0, saturate(0.5 + 0.6 * dir.y)) * min(lump, 1.0);
    } else {
      let thick = select(0.14, 0.18, tree);
      at = vec3f(corner.x * thick, mix(-0.25, middle, corner.y), corner.z * thick);
      out.normal = axes * vec3f(corner.x, 0.0, corner.z);
      out.open = 0.5;
    }
    let base = origin + i.a;
    out.at = base + axes * at * kept(base, HEDGE_REACH);
    out.local = at + vec3f(seed * 7.31, 0.0, 0.0);
    out.height = at.y;
  }
  return out;
}

//#shadow

@group(0) @binding(0) var<uniform> viewProj: mat4x4f;

@vertex
fn vs_shadow(i: Instance, @location(0) corner: vec4f, @location(1) face: vec4f) -> @builtin(position) vec4f {
  let s = shape(i, corner, face);
  // All corners of a part the piece lacks fall on one point.
  if (!s.exists) { return vec4f(0.0); }
  return viewProj * vec4f(s.at, 1.0);
}

//#scene

const PAINT = vec3f(0.62, 0.62, 0.58);
const TIMBER = vec3f(0.17, 0.14, 0.105);
const BARK = vec3f(0.09, 0.065, 0.045);
const LEAF = vec3f(0.075, 0.125, 0.035);

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) normal: vec3f,
  @location(2) local: vec3f,
  // Metres above the ground, and the share of the sky in sight.
  @location(3) place: vec2f,
  // Part, type and seed.
  @location(4) @interpolate(flat) code: vec3u,
  // Wetness and cm of fresh snow.
  @location(5) weather: vec2f,
}

@vertex
fn vs(i: Instance, @location(0) corner: vec4f, @location(1) face: vec4f) -> Varyings {
  let s = shape(i, corner, face);
  var out: Varyings;
  if (!s.exists) { return out; }
  out.position = frame.viewProj * vec4f(s.at, 1.0);
  out.offset = s.at;
  out.normal = s.normal;
  out.local = s.local;
  out.place = vec2f(s.height, s.open);
  out.code = vec3u(u32(corner.w), i.code.x & 3u, i.code.y);
  out.weather = sky_weather(s.at);
  return out;
}

// leaf_noise for a footprint `f` cells wide, gone before the cells shrink to two pixels.
fn filtered_noise(p: vec3f, f: f32) -> vec4f {
  let weight = 1.0 - smoothstep(0.25, 0.7, f);
  if (weight <= 0.0) { return vec4f(0.0); }
  return leaf_noise(p) * weight;
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  // Derivatives first, in uniform control flow.
  let f = max(length(fwidth(in.local)), 1e-3);
  let part = in.code.x;
  let kind = in.code.y;
  let toEye = -normalize(in.offset);
  let up = normalize(frame.camUp * frame.camRadius + in.offset);
  let leafy = part == BODY || part == CAP || part == CROWN;
  var n = normalize(in.normal);
  var albedo: vec3f;
  var lift: f32;
  var open = in.place.y;

  if (leafy) {
    // Clumps of twigs, and leaves.
    let clump = filtered_noise(in.local / 0.55, f / 0.55);
    let leaf = filtered_noise(in.local / 0.13, f / 0.13);
    albedo = LEAF * max(1.0 + 0.3 * clump.w + 0.45 * leaf.w, 0.6) * mix(vec3f(1.0), vec3f(1.2, 1.08, 0.8), saturate(clump.x));
    // No two bushes alike: from a deep green to a yellow one.
    if (kind == BUSH) {
      let tone = fract(f32(in.code.z & 1023u) * 0.381);
      albedo *= mix(vec3f(0.7, 0.82, 0.95), vec3f(1.4, 1.2, 0.75), tone);
    }
    open = max(open * (1.0 + 0.25 * min(clump.w, 0.0)), 0.6);
    n = normalize(n + 0.6 * leaf.xyz + 0.4 * clump.xyz);
    lift = select(0.4, select(1.2, 3.0, is_tree(in.code.z)), part == CROWN);
  } else {
    // Flat pickets and rails are seen from both sides.
    if (dot(n, toEye) < 0.0) { n = -n; }
    var base = select(TIMBER, PAINT, kind == PICKET_FENCE);
    if (part == TRUNK) { base = BARK; }
    let grain = filtered_noise(in.local / vec3f(0.5, 0.05, 0.05), f / 0.05);
    let weathered = filtered_noise(in.local / 0.7, f / 0.7);
    let worn = select(1.0, 0.35, kind == PICKET_FENCE);
    albedo = base * (1.0 + worn * (0.2 * grain.x + 0.25 * weathered.x));
    lift = 0.2;
  }

  // Wet and snowed on; what faces the ground stays dry.
  let flatness = dot(n, up);
  let wet = in.weather.x * saturate(1.0 + flatness);
  var snow = 0.0;
  if (in.weather.y > 0.05) {
    let patches = filtered_noise(in.local / 0.4, f / 0.4).y;
    snow = sky_snowCover(in.weather.y, flatness, saturate(0.5 + 0.7 * patches), 1.0 - smoothstep(0.1, 0.5, f));
  }
  if (leafy) {
    albedo = sky_foliage(albedo, wet, 0.01 * wet, snow);
    // Soft as the engine's shrubs: the sky reaches the shaded side, and the sun
    // comes through the leaves.
    let behind = max(-dot(n, frame.sunDir), 0.0);
    n = normalize(n + up * 0.5 + frame.sunDir * (0.1 + 0.7 * behind));
  } else {
    albedo = mix(sky_wetAlbedo(albedo, wet, 0.5), sky_SNOW, snow);
  }

  // Looked up a little towards the sun, so that lumps and thin rails do not blotch themselves.
  let light = sky_lightLifted(in.offset, lift);
  return vec4f(shade_lit(light, albedo, 0.9, n, in.offset, open, 0.0), 1.0);
}
