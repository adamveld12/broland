// The water at many points, from the same waves and displacement that draw it.
// Appended to Ocean.wgsl. Offsets are metres from the camera in surface axes.

struct sim_Point {
  // xyz: the place at sea level, w: depth of the water
  at: vec4f,
  // xyz: vertical there, w: seconds of waves since this slot was last read, negative without a last read
  up: vec4f,
  // xyz: how far the camera has moved since then
  shift: vec4f,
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

@compute @workgroup_size(1)
fn sim_probe(@builtin(global_invocation_id) id: vec3u) {
  let point = sim_points[id.x];
  let vertical = point.up.xyz;
  let depth = point.at.w;
  // Waves move water sideways: find the point of the flat sea that ends up at the place.
  var source = point.at.xyz;
  var moved = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    moved = ocean_displace(source, vertical, 0.0, depth);
    source = point.at.xyz - (moved - vertical * dot(moved, vertical));
  }
  moved = ocean_displace(source, vertical, 0.0, depth);

  let basis = ocean_basis(vertical);
  let x = basis.x * sim_REACH;
  let y = basis.y * sim_REACH;
  let along = 2.0 * x + ocean_displace(source + x, vertical, 0.0, depth) - ocean_displace(source - x, vertical, 0.0, depth);
  let across = 2.0 * y + ocean_displace(source + y, vertical, 0.0, depth) - ocean_displace(source - y, vertical, 0.0, depth);
  let normal = normalize(cross(along, across));

  // The same water as last time, followed to now.
  var velocity = vec3f(0.0);
  let dt = point.up.w;
  if (dt > 0.0) {
    let last = sim_states[id.x];
    velocity = (ocean_displace(last.source.xyz - point.shift.xyz, vertical, 0.0, depth) - last.moved.xyz) / dt;
  }
  sim_states[id.x] = sim_State(vec4f(source, 0.0), vec4f(moved, 0.0));
  sim_results[id.x] = sim_Result(vec4f(velocity, dot(moved, vertical)), vec4f(normal, 0.0));
}
