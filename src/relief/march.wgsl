// Marches over the height windows: the sky each texel of one window sees, then
// the share of the sun that reaches it. relief_Window is declared in lookup.wgsl.

struct March {
  windows: array<relief_Window, 4>,
  target_: relief_Window, // the window being written, which is level `level`
  sun: vec3f, // the direction to it; for `strike` the place it shines from, metres from the planet's centre
  level: u32,
  row: u32,
}

@group(0) @binding(0) var<uniform> march: March;
@group(0) @binding(1) var<storage, read_write> texels: array<vec2f>;
@group(0) @binding(2) var lightOut: texture_storage_2d_array<rgba16float, write>;

const SIDE = ${SIDE}u;
const HIGHEST = ${HIGHEST};
// Width of the penumbra in radians: the sun's, widened to hide the texels.
const PENUMBRA = 0.04;
// The sun's own width. The air's shadows are averaged along the view, so they
// need only be as wide as a texel.
const SUN_WIDTH = 0.0093;

// Height in this window or, past its edge, in a coarser one; far below ground
// past the last.
fn height_at(q: vec3f) -> f32 {
  for (var k = march.level; k < 4u; k++) {
    var w = march.windows[k];
    if (k == march.level) { w = march.target_; }
    let z = dot(q, w.centre);
    if (w.spacing <= 0.0 || z <= 0.5) { continue; }
    let g = vec2f(dot(q, w.axisU), dot(q, w.axisV)) * (body_RADIUS / (z * w.spacing)) + 0.5 * f32(SIDE) - 0.5;
    if (any(g < vec2f(0.0)) || any(g >= vec2f(f32(SIDE - 1u)))) { continue; }
    let i = vec2u(g);
    let f = g - vec2f(i);
    let at = w.slot * SIDE * SIDE + i.y * SIDE + i.x;
    return mix(mix(texels[at].x, texels[at + 1u].x, f.x), mix(texels[at + SIDE].x, texels[at + SIDE + 1u].x, f.x), f.y);
  }
  return -100000.0;
}

fn direction(texel: vec2u) -> vec3f {
  let w = march.target_;
  let a = (vec2f(texel) + 0.5 - 0.5 * f32(SIDE)) * (w.spacing / body_RADIUS);
  return normalize(w.centre + a.x * w.axisU + a.y * w.axisV);
}

// How high the ground stands over a level line of length `d` along `along` from
// `from_`, by the true shape: a small moon falls away too fast for a parabola.
fn rise_at(from_: vec3f, along: vec3f, up: vec3f, d: f32) -> f32 {
  let n = normalize(from_ + along * d);
  return dot(n * max(body_RADIUS + height_at(n), 0.0) - from_, up) / d;
}

// The share of the sky in sight, from the horizon in eight directions.
@compute @workgroup_size(8, 8)
fn openness(@builtin(global_invocation_id) id: vec3u) {
  let texel = vec2u(id.x, id.y + march.row);
  if (any(texel >= vec2u(SIDE))) { return; }
  let w = march.target_;
  let at = w.slot * SIDE * SIDE + texel.y * SIDE + texel.x;
  let q = direction(texel);
  let up = body_up(q);
  let u = normalize(w.axisU - up * dot(w.axisU, up));
  let v = cross(up, u);
  let own = texels[at].x + 0.05 * w.spacing;
  var hidden = 0.0;
  for (var k = 0; k < 8; k++) {
    let angle = 0.7853982 * f32(k) + 0.3;
    let along = cos(angle) * u + sin(angle) * v;
    var rise = 0.0;
    var d = 1.2 * w.spacing;
    for (var n = 0; n < 13; n++) {
      if (!body_ROUND) {
        rise = max(rise, rise_at(q * (body_RADIUS + own), along, up, d));
        d *= 1.45;
        continue;
      }
      rise = max(rise, (height_at(normalize(q + along * (d / body_RADIUS))) - own - d * d / (2.0 * body_RADIUS)) / d);
      d *= 1.45;
    }
    // Bumps of a degree or so leave the plains as bright as they were.
    hidden += max(rise / sqrt(1.0 + rise * rise) - 0.02, 0.0);
  }
  texels[at].y = 1.0 - hidden / 8.0;
}

// The share of the sun that passes the terrain, stored beside the openness, and
// for the air above the altitude where half the sun is out and the metres over
// which it rises.
@compute @workgroup_size(8, 8)
fn sun(@builtin(global_invocation_id) id: vec3u) {
  let texel = vec2u(id.x, id.y + march.row);
  if (any(texel >= vec2u(SIDE))) { return; }
  let w = march.target_;
  let at = w.slot * SIDE * SIDE + texel.y * SIDE + texel.x;
  let q = direction(texel);
  let mu = dot(q, march.sun);
  let flat_ = march.sun - q * mu;
  let across = max(length(flat_), 1e-4);
  let along = flat_ / across;
  let slope = mu / across;
  let here = texels[at];
  let own = here.x + 0.1 * w.spacing;
  var visible = 1.0;
  var edge = -10000.0;
  var soft = 1.0;
  var d = w.spacing;
  for (var n = 0; n < 96; n++) {
    var ray = own + d * slope + d * d / (2.0 * body_RADIUS);
    var under = q + along * (d / body_RADIUS);
    if (!body_ROUND) {
      under = q * (body_RADIUS + own) + march.sun * d;
      ray = length(under) - body_RADIUS;
    }
    if (ray - 0.5 * PENUMBRA * d > HIGHEST) { break; }
    let over = ray - height_at(normalize(under));
    visible = min(visible, saturate(0.5 + over / (d * PENUMBRA)));
    if (own - over > edge) {
      edge = own - over;
      soft = max(d * SUN_WIDTH, w.spacing);
    }
    d += max(0.8 * w.spacing, 0.09 * d);
  }
  visible = visible * visible * (3.0 - 2.0 * visible);
  textureStore(lightOut, texel, w.slot, vec4f(visible, here.y, min(edge, 60000.0), min(soft, 60000.0)));
}

// The share of a lightning strike's light that passes the terrain.
@compute @workgroup_size(8, 8)
fn strike(@builtin(global_invocation_id) id: vec3u) {
  let w = march.target_;
  let at = w.slot * SIDE * SIDE + id.y * SIDE + id.x;
  let ground = direction(id.xy) * (body_RADIUS + texels[at].x + 0.1 * w.spacing);
  let to = march.sun - ground;
  let far = length(to);
  let along = to / far;
  var visible = 1.0;
  var d = w.spacing;
  for (var n = 0; n < 96 && d < far; n++) {
    let ray = ground + along * d;
    let height = length(ray) - body_RADIUS;
    if (height - 0.5 * PENUMBRA * d > HIGHEST) { break; }
    visible = min(visible, saturate(0.5 + (height - height_at(normalize(ray))) / (d * PENUMBRA)));
    d += max(0.8 * w.spacing, 0.09 * d);
  }
  textureStore(lightOut, id.xy, ${SLOTS}u + march.level, vec4f(visible * visible * (3.0 - 2.0 * visible)));
}
