struct Pass {
  // Size of the output, half the scene's.
  size: vec2f,
  // Which pixel of each 2x2 output block is marched this frame.
  offset: vec2f,
  // Previous camera: right and up scaled by the projection, and forward.
  prevX: vec3f,
  reset: f32,
  prevY: vec3f,
  // Simulation seconds since the previous frame.
  simDt: f32,           // seconds the clouds changed by: simulated, carried by wind, or repainted
  prevZ: vec3f,
  // Counts the visits of a pixel, for the jitter.
  visit: f32,
  // Camera movement since the previous frame, surface axes.
  delta: vec3f,
  // Radians per output pixel.
  pixelAngle: f32,
  // Cloud movement since the previous frame, surface axes.
  motion: vec3f,
  // 1 while lightning lights the clouds, which no average may outlast.
  lit: f32,
  // Metres upwind that the rain seen at a height fell from, per metre below
  // the cloud, and the share of it that is snow.
  rainSlant: vec3f,
  rainSnow: f32,
}
@group(1) @binding(0) var<uniform> pass_u: Pass;
@group(1) @binding(1) var sceneDepth: texture_depth_2d;
// See src/cities/glow.wgsl; the march alone has these.
@group(1) @binding(8) var cityMap: texture_2d<f32>;
@group(1) @binding(9) var<uniform> cityGlow: city_Glow;
@group(1) @binding(10) var citySampler: sampler;

const CLOUD_BASE = 1200.0;
const CLOUD_TOP = 9000.0;
const FAR = 1e9;
// Rain is marched under this altitude, from where the drops drawn one by one
// end, and no further than RAIN_REACH.
const RAIN_TOP = 1800.0;
const RAIN_NEAR = 300.0;
const RAIN_REACH = 60000.0;

@vertex
fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

// Screen position of an output pixel's centre, which covers scene pixels 2p and
// 2p + 1. With an odd scene size the output overhangs it by one, so dividing by
// the output's own size would not match the projection.
fn pixelUv(pixel: vec2u) -> vec2f {
  return (vec2f(pixel) + 0.5) / (0.5 * frame.viewport);
}

fn viewDir(pixel: vec2u) -> vec3f {
  let uv = pixelUv(pixel);
  let p = frame.invViewProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 1.0, 1.0);
  return normalize(p.xyz / p.w);
}

// Distance to the farthest scene surface under an output pixel, so that clouds
// reach behind silhouettes; FAR for sky.
fn sceneDistance(pixel: vec2u) -> f32 {
  let last = vec2u(textureDimensions(sceneDepth)) - 1u;
  let a = min(pixel * 2u, last);
  let b = min(a + 1u, last);
  let depth = min(
    min(textureLoad(sceneDepth, a, 0), textureLoad(sceneDepth, b, 0)),
    min(textureLoad(sceneDepth, vec2u(a.x, b.y), 0), textureLoad(sceneDepth, vec2u(b.x, a.y), 0)),
  );
  if (depth <= 0.0) { return FAR; }
  let uv = pixelUv(pixel);
  let p = frame.invViewProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  return min(length(p.xyz / p.w), FAR);
}

// Ray parameters where the ray at zenith cosine mu crosses the sphere at
// altitude a; (FAR, -FAR) on a miss. c is formed from altitudes so that no
// planet radii are subtracted.
fn sphere(mu: f32, a: f32) -> vec2f {
  let b = frame.camRadius * mu;
  let c = (frame.camAltitude - a) * (2.0 * body_RADIUS + frame.camAltitude + a);
  let disc = b * b - c;
  if (disc <= 0.0) { return vec2f(FAR, -FAR); }
  let q = -(b + select(-1.0, 1.0, b >= 0.0) * sqrt(disc));
  if (q == 0.0) { return vec2f(0.0); }
  let other = c / q;
  return vec2f(min(q, other), max(q, other));
}

// The part of a ray that may cross falling rain, as (start, end).
fn rainSpan(mu: f32, limit: f32) -> vec2f {
  if (frame.camAltitude > 30000.0) { return vec2f(0.0); }
  let top = sphere(mu, RAIN_TOP);
  var span = vec2f(0.0, top.y);
  if (frame.camAltitude >= RAIN_TOP) {
    if (top.x <= 0.0 || top.x >= FAR) { return vec2f(0.0); }
    span = vec2f(top.x, top.y);
  }
  var end = min(span.y, limit);
  if (frame.camAltitude > 0.0) {
    let sea = sphere(mu, 0.0);
    if (sea.x > 0.0 && sea.y > 0.0) { end = min(end, sea.x); }
  }
  let start = max(span.x, RAIN_NEAR);
  return vec2f(start, min(end, start + RAIN_REACH));
}

// The parts of a ray inside the cloud shell, as (start, end, start, end), ended
// by the sea or by `limit`. A part with start >= end is empty.
fn segments(mu: f32, limit: f32) -> vec4f {
  let top = sphere(mu, CLOUD_TOP);
  if (top.y <= 0.0) { return vec4f(0.0); }
  var end = limit;
  if (frame.camAltitude > 0.0) {
    let sea = sphere(mu, 0.0);
    if (sea.x > 0.0 && sea.y > 0.0) { end = min(end, sea.x); }
  }
  let outer = vec2f(max(top.x, 0.0), top.y);
  let hole = sphere(mu, CLOUD_BASE);
  var s = vec4f(outer, 0.0, 0.0);
  if (hole.y > 0.0) {
    if (hole.x <= 0.0) {
      s = vec4f(hole.y, outer.y, 0.0, 0.0);
    } else {
      s = vec4f(outer.x, hole.x, hole.y, outer.y);
    }
  }
  return vec4f(s.x, min(s.y, end), s.z, min(s.w, end));
}
