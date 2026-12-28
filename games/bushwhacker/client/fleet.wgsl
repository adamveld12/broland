// The other players' planes: one mesh a model, drawn once for each plane of it.
// The engine's frame.wgsl and lighting WGSL and paint.wgsl are prepended.

struct Part {
  pivot: vec3f, // of what turns, in the model
  kind: u32,
  glow: vec3f, // of a lamp, on the screen's scale
  value: f32, // a lamp's bit, the travel of a ramp or door in radians, or the gear a node belongs to
}

@group(1) @binding(0) var<uniform> parts: array<Part, 16>;

const PROPELLER = 1u;
const GEAR = 2u;
const SKI = 3u;
const RAMP = 4u;
const DOOR = 5u;
const LAMP = 6u;
const BUSH_GEAR = 7u;

struct Vertex {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) colour: vec3f,
  @location(3) material: vec2f,
  @location(4) part: f32,
}

struct Plane {
  // Rows of the matrix from the model to camera-relative surface axes.
  @location(5) x: vec4f,
  @location(6) y: vec4f,
  @location(7) z: vec4f,
  @location(8) motion: vec2f, // the propellers' angle, and seconds the cargo door and ramp have been opening
  @location(9) state: vec2u, // the packet's bits, and the bush plane's gear
}

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f, // from the camera, m
  @location(1) normal: vec3f,
  @location(2) colour: vec3f,
  @location(3) material: vec2f, // roughness, metallic
  @location(4) glow: vec3f,
}

fn about_x(v: vec3f, angle: f32) -> vec3f {
  let c = cos(angle);
  let s = sin(angle);
  return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}

fn about_z(v: vec3f, angle: f32) -> vec3f {
  let c = cos(angle);
  let s = sin(angle);
  return vec3f(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}

@vertex
fn vs(vertex: Vertex, plane: Plane) -> Varyings {
  let part = parts[u32(vertex.part)];
  let bits = plane.state.x;
  var at = vertex.position;
  var normal = vertex.normal;
  var glow = vec3f(0.0);
  var hidden = false;
  switch part.kind {
    case PROPELLER: {
      at = part.pivot + about_z(at - part.pivot, plane.motion.x);
      normal = about_z(normal, plane.motion.x);
    }
    case GEAR: { hidden = (bits & 16u) == 0u; }
    case SKI: {
      hidden = (bits & 16u) == 0u;
      if ((bits & 32u) == 0u) { at.y += 0.38; }
    }
    case RAMP, DOOR: {
      // The door opens in two seconds, then the ramp comes down in four.
      let out = select(clamp((plane.motion.y - 2.0) / 4.0, 0.0, 1.0), clamp(plane.motion.y / 2.0, 0.0, 1.0), part.kind == DOOR);
      at = part.pivot + about_x(at - part.pivot, part.value * out);
      normal = about_x(normal, part.value * out);
    }
    case LAMP: {
      if ((bits & (1u << u32(part.value))) != 0u) { glow = part.glow; }
    }
    case BUSH_GEAR: { hidden = plane.state.y != u32(part.value); }
    default: {}
  }
  let p = vec4f(at, 1.0);
  let offset = vec3f(dot(plane.x, p), dot(plane.y, p), dot(plane.z, p));
  let turned = vec3f(dot(plane.x.xyz, normal), dot(plane.y.xyz, normal), dot(plane.z.xyz, normal));
  // All corners of a hidden part in one point: nothing is drawn.
  let position = select(frame.viewProj * vec4f(offset, 1.0), vec4f(0.0), hidden);
  return Varyings(position, offset, turned, vertex.colour, vertex.material, glow);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  return painted(in.offset, in.normal, in.colour, in.material, in.glow);
}
