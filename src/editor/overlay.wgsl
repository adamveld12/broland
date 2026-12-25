// Screen-space capsules, discs and squares, a constant size on screen. They are
// drawn over the finished image and dimmed where the terrain hides them.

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

struct Screen {
  size: vec2f,  // of the output, pixels
  scale: f32,   // output pixels per CSS pixel
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var sceneDepth: texture_depth_2d;
@group(1) @binding(1) var<uniform> screen: Screen;

const NEAR = 0.1;
const HIDDEN_ALPHA = 0.35;

struct Vertex {
  @builtin(position) position: vec4f,
  // Pixels from the first end, along and across the shape.
  @location(0) @interpolate(linear) local: vec2f,
  @location(1) @interpolate(linear) inverseW: f32,
  @location(2) @interpolate(flat) length: f32,
  @location(3) @interpolate(flat) radius: f32,
  @location(4) @interpolate(flat) shape: u32,
  @location(5) @interpolate(flat) color: vec4f,
}

@vertex fn vs(
  @builtin(vertex_index) index: u32,
  @location(0) a: vec3f,
  @location(1) b: vec3f,
  @location(2) radius: f32,
  @location(3) shape: u32,
  @location(4) color: vec4f,
) -> Vertex {
  var ca = frame.viewProj * vec4f(a, 1.0);
  var cb = frame.viewProj * vec4f(b, 1.0);
  var out: Vertex;
  if (ca.w < 0.2 && cb.w < 0.2) {
    out.position = vec4f(2.0, 2.0, 2.0, 1.0);
    return out;
  }
  if (ca.w < 0.2) { ca = mix(ca, cb, (0.2 - ca.w) / (cb.w - ca.w)); }
  if (cb.w < 0.2) { cb = mix(cb, ca, (0.2 - cb.w) / (ca.w - cb.w)); }
  let pa = (ca.xy / ca.w * vec2f(0.5, -0.5) + 0.5) * screen.size;
  let pb = (cb.xy / cb.w * vec2f(0.5, -0.5) + 0.5) * screen.size;
  let len = length(pb - pa);
  var dir = vec2f(1.0, 0.0);
  if (len > 1e-3) { dir = (pb - pa) / len; }
  let r = radius * screen.scale;
  let reach = r + 1.0;
  let corner = vec2u(u32(index == 1u || index == 4u || index == 5u), u32(index == 2u || index == 3u || index == 5u));
  let along = select(-reach, len + reach, corner.x == 1u);
  let across = select(-reach, reach, corner.y == 1u);
  let p = pa + dir * along + vec2f(-dir.y, dir.x) * across;
  out.position = vec4f((p / screen.size - 0.5) * vec2f(2.0, -2.0), 0.0, 1.0);
  out.local = vec2f(along, across);
  out.inverseW = mix(1.0 / ca.w, 1.0 / cb.w, clamp(along / max(len, 1e-3), 0.0, 1.0));
  out.length = len;
  out.radius = r;
  out.shape = shape;
  out.color = color;
  return out;
}

@fragment fn fs(in: Vertex) -> @location(0) vec4f {
  let offset = vec2f(in.local.x - clamp(in.local.x, 0.0, in.length), in.local.y);
  var d = length(offset) - in.radius;
  if (in.shape == 2u) { d = max(abs(offset.x), abs(offset.y)) - in.radius; }
  var color = in.color.rgb;
  // Points have a dark rim, so they read on any ground.
  if (in.shape != 0u && d > -1.5 * screen.scale) { color = vec3f(0.02); }
  var alpha = in.color.a * clamp(0.5 - d, 0.0, 1.0);

  let texel = vec2i(in.position.xy / screen.size * vec2f(textureDimensions(sceneDepth)));
  let depth = textureLoad(sceneDepth, texel, 0);
  let w = 1.0 / in.inverseW;
  if (depth > 0.0 && NEAR / depth < w * 0.99 - 1.0) { alpha *= HIDDEN_ALPHA; }
  return vec4f(color, alpha);
}
