// The buildings of a city as boxes with a flat or pitched roof, whose windows
// are drawn and lit by the fragment shader. Put `Frame`, `frame` and the sky's
// lighting before it.

struct Building {
  // The lowest ground under its middle, surface axes: whole metres and the rest.
  whole: vec3i,
  width: f32,
  fraction: vec3f,
  depth: f32,
  along: vec3f,   // unit axis of the width
  height: f32,    // from the ground floor to the eaves; 0 for none
  floor: f32,     // of the ground floor over the foot
  ridge: f32,     // of the roof over the eaves, 0 where it is flat
  kind: u32,      // 0 house, 1 block, 2 tower
  look: u32,
}

struct Camera {
  whole: vec3i,
  fraction: vec3f,
}

@group(1) @binding(0) var<storage, read> buildings: array<Building>;
@group(1) @binding(1) var<uniform> camera: Camera;
// The buildings to draw.
@group(1) @binding(2) var<storage, read> list: array<u32>;

// Metres to which each kind is drawn.
const REACHES = array<f32, 3>(${REACHES});
const ROOF = 4u;

struct Placed {
  offset: vec3f,
  normal: vec3f,
  // Metres along the wall from its left end, and above the ground floor.
  own: vec2f,
  // The wall's length, and 4 for a roof in place of the wall's number.
  wall: f32,
  face: u32,
}

// Four walls, the two sides of the roof and its two gables.
fn place(vertex: u32, instance: u32) -> Placed {
  let b = buildings[instance];
  let at = vec3f(b.whole - camera.whole) + (b.fraction - camera.fraction);
  let up = normalize(vec3f(b.whole) + b.fraction);
  let along = normalize(b.along - up * dot(b.along, up));
  let axes = mat3x3f(along, cross(up, along), up);
  let half = 0.5 * vec2f(b.width, b.depth);
  let eaves = b.floor + b.height;
  let face = vertex / 6u;
  // Left to right as seen from outside, and foot to top.
  let corner = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0))[vertex % 6u];
  var p: vec3f;
  var normal: vec3f;
  var wall = 0.0;
  var number = ROOF;
  if (face < 4u) {
    let turn = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(-1.0, 0.0), vec2f(0.0, -1.0))[face];
    let outward = vec2f(turn.y, -turn.x);
    let reach = abs(dot(turn, half));
    p = vec3f(outward * abs(dot(outward, half)) + turn * reach * (2.0 * corner.x - 1.0), corner.y * eaves);
    normal = vec3f(outward, 0.0);
    wall = 2.0 * reach;
    number = face;
  } else if (face < 6u) {
    let side = select(1.0, -1.0, face == 4u);
    p = vec3f(-side * half.x * (2.0 * corner.x - 1.0), side * half.y * (1.0 - corner.y), eaves + b.ridge * corner.y);
    normal = normalize(vec3f(0.0, side * b.ridge, half.y));
  } else {
    let side = select(-1.0, 1.0, vertex < 39u);
    let y = array<f32, 3>(-1.0, 1.0, 0.0)[vertex % 3u];
    p = vec3f(side * half.x, side * y * half.y, eaves + select(0.0, b.ridge, y == 0.0));
    normal = vec3f(side, 0.0, 0.0);
    number = 5u;
  }
  // Far off it sinks into the ground.
  p.z *= 1.0 - smoothstep(0.75, 1.0, length(at) / REACHES[b.kind]);
  var out: Placed;
  // A slot without a building draws nothing.
  out.offset = at + axes * p * select(0.0, 1.0, b.height > 0.0);
  out.normal = axes * normal;
  out.own = vec2f(corner.x * wall, p.z - b.floor);
  out.wall = wall;
  out.face = number;
  return out;
}

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) @interpolate(flat) normal: vec3f,
  @location(2) own: vec2f,
  @location(3) @interpolate(flat) size: vec2f, // the wall's length, and its height over the ground floor
  @location(4) @interpolate(flat) what: vec3u, // face, kind, look
}

// Metres that a pixel covers at one metre from the camera.
fn pixel() -> f32 {
  let up = vec3f(frame.viewProj[0][1], frame.viewProj[1][1], frame.viewProj[2][1]);
  return 2.0 / (frame.viewport.y * length(up));
}

// Hides the ground behind blocks and towers before it is shaded: a plain box that
// stays two pixels inside the building, whose edges take in what is beside them.
@vertex
fn vs_mask(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> @builtin(position) vec4f {
  let b = buildings[list[index]];
  let at = vec3f(b.whole - camera.whole) + (b.fraction - camera.fraction);
  let up = normalize(vec3f(b.whole) + b.fraction);
  let along = normalize(b.along - up * dot(b.along, up));
  let away = length(at);
  let inset = 2.0 * pixel() * (away + b.height);
  let half = 0.5 * vec2f(b.width, b.depth) - inset;
  let top = (b.floor + b.height) * (1.0 - smoothstep(0.75, 1.0, away / REACHES[b.kind])) - inset;
  // Not one that the camera may be in: from inside, walls are not there.
  let beside = length(at - up * dot(at, up)) > length(half) + 5.0;
  if (b.kind == 0u || !beside || b.height <= 0.0 || top <= 0.0 || min(half.x, half.y) <= 0.0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  // Walls as in `place`, then the top.
  let face = vertex / 6u;
  let corner = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0))[vertex % 6u];
  var p = vec3f(half * (2.0 * corner - 1.0), top);
  if (face < 4u) {
    let turn = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(-1.0, 0.0), vec2f(0.0, -1.0))[face];
    p = vec3f((vec2f(turn.y, -turn.x) + turn * (2.0 * corner.x - 1.0)) * half, corner.y * top);
  }
  return frame.viewProj * vec4f(at + mat3x3f(along, cross(up, along), up) * p, 1.0);
}

@fragment
fn fs_mask() -> @location(0) vec4f {
  return vec4f(0.0);
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Varyings {
  let instance = list[index];
  let p = place(vertex, instance);
  let b = buildings[instance];
  return Varyings(frame.viewProj * vec4f(p.offset, 1.0), p.offset, p.normal, p.own, vec2f(p.wall, b.height), vec3u(p.face, b.kind, b.look));
}

fn scramble(x: u32) -> u32 {
  var h = (x ^ (x >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 13u)) * 0x297a2d39u;
  return h ^ (h >> 16u);
}

fn random(x: u32) -> f32 {
  return f32(scramble(x) & 0xffffu) / 65535.0;
}

// Share of a pixel `wide` across that lies in the stretch from `low` to `high`.
fn within(x: f32, low: f32, high: f32, wide: f32) -> f32 {
  return saturate((x - low) / wide + 0.5) * saturate((high - x) / wide + 0.5);
}

// The same for the mean of openings from `low` to `high` that repeat every `pitch` metres.
fn repeated(x: f32, pitch: f32, low: f32, high: f32, wide: f32) -> f32 {
  let ends = vec2f(x - 0.5 * wide, x + 0.5 * wide);
  let whole = floor(ends / pitch);
  let open = whole * (high - low) + clamp(ends - whole * pitch - low, vec2f(0.0), vec2f(high - low));
  return (open.y - open.x) / wide;
}

const HOUSES = array<vec3f, 6>(vec3f(0.62, 0.59, 0.53), vec3f(0.55, 0.47, 0.36), vec3f(0.33, 0.15, 0.1), vec3f(0.5, 0.5, 0.48), vec3f(0.42, 0.36, 0.28), vec3f(0.6, 0.52, 0.4));
const TOWERS = array<vec3f, 6>(vec3f(0.34, 0.33, 0.31), vec3f(0.24, 0.25, 0.27), vec3f(0.42, 0.38, 0.32), vec3f(0.27, 0.17, 0.13), vec3f(0.18, 0.2, 0.23), vec3f(0.48, 0.47, 0.45));
const TILES = array<vec3f, 4>(vec3f(0.27, 0.1, 0.055), vec3f(0.09, 0.09, 0.1), vec3f(0.17, 0.09, 0.06), vec3f(0.13, 0.12, 0.11));
const GLASS = vec3f(0.035, 0.045, 0.055);

// Radiance of a lit window. By day it is lost in the sun.
const LAMP = 0.3;
// Light on level ground, as a share of the sun's from above, between which the lamps go on.
const DUSK = vec2f(0.004, 0.03);

fn lamp_id(seed: u32, cell: vec2f) -> u32 {
  return scramble(seed ^ (u32(i32(cell.x) + 64) * 0x9e3779b1u)) ^ scramble(u32(i32(cell.y) + 64) * 0x85ebca6bu);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let face = in.what.x;
  let kind = in.what.y;
  let look = in.what.z;
  // Half as wide again as a pixel, or rows of windows a few pixels apart beat with the pixels.
  let wide = max(1.5 * fwidth(in.own), vec2f(0.005));
  let shade = 0.85 + 0.3 * f32((look >> 8u) & 255u) / 255.0;
  var color = select(TOWERS[(look & 0xffffu) % 6u], HOUSES[(look & 0xffffu) % 6u], kind < 2u || (look & 0x10000u) == 0u) * shade;
  // A house of a few pixels has the mean of its walls and roof, or it sparkles as they come and go.
  let across = 10.0 / (length(in.offset) * pixel());
  let blur = select(0.0, 1.0 - smoothstep(2.0, 7.0, across), kind == 0u);
  let tiles = TILES[(look >> 4u) % 4u] * shade;
  let plain = mix(color, tiles, 0.5);
  let normal = normalize(mix(in.normal, normalize(frame.camUp * frame.camRadius + in.offset), 0.8 * blur));
  var roughness = 0.85;
  var lamps = vec3f(0.0);
  if (face == ROOF) {
    color = select(tiles, vec3f(0.2, 0.195, 0.19) * shade, abs(dot(in.normal, normalize(frame.camUp * frame.camRadius + in.offset))) > 0.999);
  } else if (face < ROOF) {
    // Windows between whole numbers of storeys and bays.
    let storey = select(3.4, 2.8, kind == 0u);
    let glazed = kind == 2u && (look & 0x20000u) != 0u;
    let bay = select(select(2.9, 3.4, kind == 0u), 1.7, glazed);
    let bays = max(floor(in.size.x / bay), 1.0);
    let pitch = vec2f(in.size.x / bays, storey);
    let cell = floor(in.own / pitch);
    let inset = select(vec2f(0.24, 0.26) * pitch, vec2f(0.1, 0.3), glazed);
    let top = select(0.86 * storey, storey - 0.15, glazed);
    let far = smoothstep(vec2f(0.35), vec2f(1.0), wide / pitch);
    let open = vec2f(repeated(in.own.x, pitch.x, inset.x, pitch.x - inset.x, wide.x), repeated(in.own.y, storey, inset.y, top, wide.y));
    let window = open.x * open.y * within(in.own.y, 0.0, floor((in.size.y + 0.1) / storey) * storey, wide.y);
    // From afar a patch of windows shares one lamp, so that a tower glitters
    // where the plain mean would glow evenly.
    let coarse = max(far.x, far.y);
    let block = floor(cell / exp2(ceil(log2(max(max(wide.x / pitch.x, wide.y / pitch.y), 1.0)))));
    let id = lamp_id(look ^ (face << 10u), cell);
    let group = random(lamp_id(look ^ (face << 11u), block));
    let busy = select(select(0.16, 0.2, kind == 1u), 0.24, kind == 2u);
    let on = mix(step(random(id), busy) * (0.45 + 0.55 * random(id + 1u)), busy * 0.72 * 3.0 * group * group, coarse);
    // A warm lamp is deep orange: tone mapping takes the colour of paler ones at night.
    let cool = select(0.1, 0.6, kind == 2u && (look & 0x40000u) != 0u);
    let warm = mix(vec3f(1.0, 0.31, 0.055), vec3f(0.85, 0.92, 1.0), cool * mix(random(id + 2u), 0.5, coarse));
    lamps = LAMP * window * on * warm;
    color = mix(color, GLASS, window);
    roughness = mix(roughness, 0.25, window);
    // The foot in the ground.
    color = mix(vec3f(0.2, 0.19, 0.18), color, saturate(in.own.y / wide.y + 0.5));
  }
  color = mix(color, plain, blur);
  let light = sky_lightAt(in.offset);
  let day = dot(light.diffuse + light.sun * max(light.muS, 0.0), vec3f(0.3, 0.6, 0.1)) / 9.8;
  lamps *= 1.0 - smoothstep(DUSK.x, DUSK.y, day);
  return vec4f(shade_lit(light, color, roughness, normal, in.offset, 1.0, 0.0) + lamps, 1.0);
}

@group(0) @binding(0) var<uniform> cascade: mat4x4f;

@vertex
fn vs_shadow(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> @builtin(position) vec4f {
  return cascade * vec4f(place(vertex, list[index]).offset, 1.0);
}
