// Ground strikes as segments, each a quad around its line on screen, added to
// the HDR scene: tested against the scene's depth and dimmed by nearer cloud.

struct Bolt {
  // The strike's foot, metres from the camera.
  foot: vec3f,
  // Radiance of the core.
  light: f32,
  // Vertical field of view, radians.
  fovY: f32,
}

struct Segment {
  // Metres from the foot.
  a: vec3f,
  share: f32, // of the light: less in branches
  b: vec3f,
  radius: f32, // metres
}

@group(1) @binding(0) var<uniform> bolts: array<Bolt, BOLTS>;
@group(1) @binding(1) var<storage, read> segments: array<Segment>;
@group(1) @binding(2) var cloudColor: texture_2d<f32>;
@group(1) @binding(3) var cloudDistance: texture_2d<f32>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) a: vec2f,
  @location(1) @interpolate(flat) b: vec2f,
  // Half width of the core in pixels, and the segment's radiance.
  @location(2) @interpolate(flat) core: f32,
  @location(3) @interpolate(flat) light: f32,
  @location(4) distance: f32,
}

@vertex
fn vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  let s = segments[i];
  let bolt = bolts[i / SEGMENTS];
  let pa = bolt.foot + s.a;
  let pb = bolt.foot + s.b;
  let ca = frame.viewProj * vec4f(pa, 1.0);
  let cb = frame.viewProj * vec4f(pb, 1.0);
  var out: Out;
  if (min(ca.w, cb.w) <= 1.0) {
    out.position = vec4f(0.0, 0.0, 0.0, 1.0);
    return out;
  }
  let half = vec2f(0.5, -0.5) * frame.viewport;
  out.a = ca.xy / ca.w * half + 0.5 * frame.viewport;
  out.b = cb.xy / cb.w * half + 0.5 * frame.viewport;
  let distance = 0.5 * (length(pa) + length(pb));
  out.core = max(s.radius * frame.viewport.y / (distance * bolt.fovY), 0.6);
  let reach = max(5.0 * out.core, 4.0);
  let line = out.b - out.a;
  let along = line / max(length(line), 1e-4);
  let end = (v & 1u) == 1u;
  let side = select(-1.0, 1.0, v >= 2u);
  let at = select(out.a - along * out.core, out.b + along * out.core, end) + vec2f(-along.y, along.x) * side * reach;
  let clip = select(ca, cb, end);
  out.position = vec4f((at / frame.viewport * 2.0 - 1.0) * vec2f(1.0, -1.0) * clip.w, clip.z, clip.w);
  out.light = bolt.light * s.share;
  out.distance = distance;
  return out;
}

@fragment
fn fragment(in: Out) -> @location(0) vec4f {
  let line = in.b - in.a;
  let p = in.position.xy - in.a;
  let h = clamp(dot(p, line) / max(dot(line, line), 1e-4), 0.0, 1.0);
  let d = length(p - line * h);
  var shape = 1.0 - smoothstep(in.core - 0.5, in.core + 0.5, d);
  // Only the sides glow: round the ends the segments' glows would add into beads.
  let inside = dot(p, line) >= 0.0 && dot(p, line) < dot(line, line);
  if (inside) { shape += 0.02 * exp(-d / (1.5 * in.core)); }
  var light = in.light * shape;
  let at = min(vec2u(in.position.xy) / 2u, textureDimensions(cloudColor) - 1u);
  let nearest = textureLoad(cloudDistance, at, 0).r;
  if (nearest > 0.0 && nearest < 0.95 * in.distance) { light *= textureLoad(cloudColor, at, 0).a; }
  return vec4f(vec3f(0.75, 0.82, 1.0) * light, 0.0);
}
