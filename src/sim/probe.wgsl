// The water at many points, from the same waves and displacement that draw it.
// Appended to Ocean.wgsl. Offsets are metres from the camera in surface axes.
// Lakes have the waves of the wind (`ocean_lake`); flowing rivers are level.
// The waves of hulls and splashes (waves-made.wgsl, prepended) are felt only by points that
// ask, and never a hull's own by its own points: it would shake itself.

struct sim_Point {
  // xyz: the place at sea level, or on a lake or river at its height, w: depth of the sea
  at: vec4f,
  // xyz: vertical there, w: seconds of waves since this slot was last read, negative without a last read
  up: vec4f,
  // xyz: how far the camera has moved since then, w: 0 to feel no wakes, 1 all, 2 + i all but hull i's
  shift: vec4f,
  // x: height of a lake's or river's surface above the sea, y: its depth, 0 on the sea,
  // z: share of its waves that ice leaves it, w: the depth by which the wind's die out,
  // 0 on a river, which is level
  inland: vec4f,
}

struct sim_State {
  // The point of the flat sea that was under the place, and where the waves had moved it.
  source: vec4f,
  moved: vec4f,
}

struct sim_Result {
  // xyz: velocity of the water, w: height
  velocity: vec4f,
  normal: vec4f,
}

@group(0) @binding(0) var<storage, read> sim_points: array<sim_Point>;
@group(0) @binding(1) var<storage, read_write> sim_states: array<sim_State>;
@group(0) @binding(2) var<storage, read_write> sim_results: array<sim_Result>;

// Metres either side of a point between which the slope is taken, the drawn vertices' spacing.
const sim_REACH = 0.4;

// Written by Wake.feel: counts, the plane that places are flattened onto (its origin from the camera
// and its axes), 16 hulls of four vec4f, 64 splashes of two, then the tracks' points of two.
@group(1) @binding(0) var<storage, read> sim_wakes: array<vec4f>;

const sim_HULLS = 4u;
const sim_SPLASHES = 68u;
const sim_POINTS = 196u;

// The height of the made waves at a place on the flat water, from the camera. `water`:
// its height above the sea and the share of the waves that it keeps.
fn sim_made(offset: vec3f, feels: f32, water: vec2f) -> f32 {
  if (feels < 0.5) { return 0.0; }
  let q = offset - sim_wakes[1].xyz;
  let p = vec2f(dot(q, sim_wakes[2].xyz), dot(q, sim_wakes[3].xyz));
  var height = 0.0;
  for (var i = 0u; i < u32(sim_wakes[0].x); i++) {
    if (i + 2u == u32(feels)) { continue; }
    let o = sim_HULLS + 4u * i;
    let hull = sim_wakes[o];
    if (hull.y < 2.0 || abs(sim_wakes[o + 3u].y - water.x) > made_LEVEL) { continue; }
    let more = sim_wakes[o + 1u];
    let at = sim_wakes[o + 2u];
    let from_it = p - at.xy;
    // A wake's trail is at most this long, and its V a third as wide.
    let lifted = sim_wakes[o + 3u].z > 0.5;
    if (!lifted && dot(from_it, from_it) < 1e6) {
      let starboard = vec2f(at.w, -at.z);
      height += made_near(vec2f(dot(from_it, at.zw), dot(from_it, starboard)), more.z, more.w,
        sim_wakes[o + 3u].x, hull.z, hull.w, more.xy).x;
    }
    // The nearest stretch of the track, newest points first.
    var least = 1e12;
    var track = vec4f(0.0);
    // Ahead of where a hull left the water there is no track.
    var beyond = false;
    let first = sim_POINTS + 2u * u32(hull.x);
    for (var j = 0u; j + 1u < u32(hull.y); j++) {
      let a = sim_wakes[first + 2u * j];
      let b = sim_wakes[first + 2u * j + 2u];
      let along = a.xy - b.xy;
      let raw = dot(p - b.xy, along) / max(dot(along, along), 1e-6);
      let t = clamp(raw, 0.0, 1.0);
      let off = p - (b.xy + t * along);
      let d = dot(off, off);
      if (d < least) {
        least = d;
        beyond = lifted && j == 0u && raw > 1.0;
        let forward = normalize(along + vec2f(1e-6, 0.0));
        let age = mix(sim_wakes[first + 2u * j + 3u].x, sim_wakes[first + 2u * j + 1u].x, t);
        track = vec4f(mix(b.z, a.z, t), dot(off, vec2f(forward.y, -forward.x)), mix(b.w, a.w, t), age);
      }
    }
    if (!beyond) { height += made_trail(track.x, track.y, track.z, track.w, hull.z, hull.w, more.xy).x; }
  }
  for (var i = 0u; i < u32(sim_wakes[0].y); i++) {
    let at = sim_wakes[sim_SPLASHES + 2u * i];
    let shape = sim_wakes[sim_SPLASHES + 2u * i + 1u];
    let r = distance(p, at.xy);
    if (r < 120.0 && abs(at.w - water.x) <= made_LEVEL) { height += made_splash(r, at.z, shape.x, shape.y).x; }
  }
  return height * water.y;
}

// The wind's waves at a point of the flat water. `lake`: its share of them and their depth.
fn sim_waves(source: vec3f, vertical: vec3f, depth: f32, lake: vec2f) -> vec3f {
  var d = ocean_displace(source, vertical, 0.0, depth);
  if (lake.x > 0.0 && lake.y > 0.0) { d += ocean_lake(source, vertical, lake.y) * lake.x; }
  return d;
}

// The displacement of a point of the flat water, with the made waves where they are felt.
fn sim_displace(source: vec3f, vertical: vec3f, depth: f32, feels: f32, water: vec2f, lake: vec2f) -> vec3f {
  return sim_waves(source, vertical, depth, lake) + vertical * sim_made(source, feels, water);
}

@compute @workgroup_size(1)
fn sim_probe(@builtin(global_invocation_id) id: vec3u) {
  let point = sim_points[id.x];
  let vertical = point.up.xyz;
  let depth = point.at.w;
  let feels = point.shift.w;
  // The sea's high waves swallow a wake; inland water has none.
  var water = vec2f(point.inland.x, ocean_wakeShore(point.inland.y) * point.inland.z);
  if (point.inland.y <= 0.0) { water = vec2f(0.0, ocean_calm() * ocean_wakeShore(depth)); }
  let lake = point.inland.zw;
  // Waves move water sideways: find the point of the flat sea that ends up at the place.
  var source = point.at.xyz;
  var moved = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    moved = sim_waves(source, vertical, depth, lake);
    source = point.at.xyz - (moved - vertical * dot(moved, vertical));
  }
  moved = sim_displace(source, vertical, depth, feels, water, lake);

  let basis = ocean_basis(vertical);
  let x = basis.x * sim_REACH;
  let y = basis.y * sim_REACH;
  let along = 2.0 * x + sim_displace(source + x, vertical, depth, feels, water, lake) - sim_displace(source - x, vertical, depth, feels, water, lake);
  let across = 2.0 * y + sim_displace(source + y, vertical, depth, feels, water, lake) - sim_displace(source - y, vertical, depth, feels, water, lake);
  let normal = normalize(cross(along, across));

  // The same water as last time, followed to now.
  var velocity = vec3f(0.0);
  let dt = point.up.w;
  if (dt > 0.0) {
    let last = sim_states[id.x];
    velocity = (sim_displace(last.source.xyz - point.shift.xyz, vertical, depth, feels, water, lake) - last.moved.xyz) / dt;
  }
  sim_states[id.x] = sim_State(vec4f(source, 0.0), vec4f(moved, 0.0));
  sim_results[id.x] = sim_Result(vec4f(velocity, dot(moved, vertical)), vec4f(normal, 0.0));
}
