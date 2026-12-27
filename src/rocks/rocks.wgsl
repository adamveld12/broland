// The stones of a world of bare ground, as boulders over the low mounds that the
// ground has where they lie. Put `Frame`, `frame` and the sky's lighting before it.

struct Rock {
  // Where it lies, surface axes: whole metres and the rest.
  whole: vec3i,
  radius: f32,     // 0 for none
  fraction: vec3f,
  turn: f32,       // about its vertical
  colour: vec3f,   // of the ground around it
  reach: f32,      // metres to which it is drawn
  shape: u32,
  shade: f32,      // of its own, about 1
}

struct Corner {
  position: vec3f,
  normal: vec3f,
}

struct Camera {
  whole: vec3i,
  fraction: vec3f,
}

@group(1) @binding(0) var<storage, read> rocks: array<Rock>;
@group(1) @binding(1) var<storage, read> corners: array<Corner>;
@group(1) @binding(2) var<uniform> camera: Camera;

const VERTICES = ${VERTICES}u;
const STONE = vec3f(${STONE});

struct Placed {
  offset: vec3f,
  normal: vec3f,
  up: vec3f,
  own: vec3f, // place on the boulder, in its radii
}

fn place(vertex: u32, instance: u32) -> Placed {
  let rock = rocks[instance];
  let corner = corners[rock.shape * VERTICES + vertex];
  let at = vec3f(rock.whole - camera.whole) + (rock.fraction - camera.fraction);
  let up = normalize(vec3f(rock.whole) + rock.fraction);
  let east = normalize(cross(select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(up.z) > 0.9), up));
  let along = cos(rock.turn) * east + sin(rock.turn) * cross(up, east);
  let axes = mat3x3f(along, cross(up, along), up);
  // Far off it sinks into the ground.
  let size = rock.radius * (1.0 - smoothstep(0.7, 1.0, length(at) / rock.reach));
  // Broader than high, a third of it in the ground.
  let form = vec3f(1.25, 1.0, 0.9);
  var out: Placed;
  out.offset = at + axes * ((corner.position * form - vec3f(0.0, 0.0, 0.18)) * size);
  out.normal = normalize(axes * (corner.normal / form));
  out.up = up;
  out.own = corner.position + f32(rock.shape) * 7.0;
  return out;
}

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) @interpolate(flat) normal: vec3f,
  @location(2) @interpolate(flat) up: vec3f,
  @location(3) own: vec3f,
  @location(4) @interpolate(flat) ground: vec3f,
  @location(5) @interpolate(flat) look: vec2f, // radius, shade
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Varyings {
  let p = place(vertex, instance);
  let rock = rocks[instance];
  return Varyings(frame.viewProj * vec4f(p.offset, 1.0), p.offset, p.normal, p.up, p.own, rock.colour, vec2f(rock.radius, rock.shade));
}

fn cell(c: vec3i) -> f32 {
  var h = dot(bitcast<vec3u>(c) * vec3u(0x8da6b343u, 0xd8163841u, 0xcb1ab31fu), vec3u(1u));
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 13u)) * 0x297a2d39u;
  return f32((h ^ (h >> 16u)) & 0xffffu) / 32767.5 - 1.0;
}

// Value noise, -1 to 1, and its slope.
fn rough(p: vec3f) -> vec4f {
  let c = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let du = 6.0 * f * (1.0 - f);
  var out = vec4f(0.0);
  for (var i = 0; i < 8; i++) {
    let o = vec3i(i & 1, (i >> 1u) & 1, i >> 2u);
    let w = select(1.0 - u, u, o == vec3i(1));
    let d = select(-du, du, o == vec3i(1));
    out += cell(c + o) * vec4f(d.x * w.y * w.z, w.x * d.y * w.z, w.x * w.y * d.z, w.x * w.y * w.z);
  }
  return out;
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  // Pits and grain, each as far as a pixel shows it.
  let pixel = length(fwidth(in.own));
  let pits = rough(in.own * 3.5) * (1.0 - smoothstep(0.1, 0.3, pixel));
  let grain = rough(in.own * 13.0) * (1.0 - smoothstep(0.03, 0.08, pixel));
  let normal = normalize(in.normal - 0.22 * pits.xyz - 0.12 * grain.xyz);
  let stone = STONE * in.look.y * (1.0 + 0.25 * pits.w + 0.2 * grain.w);
  // Dust lies on what faces up, and is blown against the foot.
  let dusty = 0.55 * smoothstep(0.45, 0.95, dot(in.normal, in.up) + 0.2 * pits.w);
  return vec4f(shade_surface(mix(stone, in.ground, dusty), 0.9, normal, in.offset), 1.0);
}

@group(0) @binding(0) var<uniform> cascade: mat4x4f;

@vertex
fn vs_shadow(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> @builtin(position) vec4f {
  return cascade * vec4f(place(vertex, instance).offset, 1.0);
}
