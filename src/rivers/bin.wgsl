// Places this frame's sprites on the screen and lists, per cell, those that
// reach it. sprites.wgsl is prepended.

// A particle as of its last change; it has flowed on since `since`.
struct Source {
  // On the sea-level sphere, surface axes: whole metres and the rest.
  whole: vec3i,
  born: f32,
  fraction: vec3f,
  z: f32, // height of the water
  velocity: vec3f,
  since: f32, // the water's clock then
  uv: vec2f,
  stopped: f32, // -1 while active
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> sources: array<Source>;
// The drawn particles' sources, oldest first, two to a word.
@group(0) @binding(2) var<storage, read> order: array<u32>;
@group(0) @binding(3) var<storage, read_write> sprites: array<Sprite>;
@group(0) @binding(4) var<storage, read_write> cells: array<atomic<u32>>;

const R = body_RADIUS;
const FADE = ${FADE};

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = id.x;
  if (n >= params.count) { return; }
  let s = sources[(order[n / 2u] >> (16u * (n % 2u))) & 0xffffu];
  let flowed = s.velocity * (params.clock - s.since);
  // Whole metres apart first, which is exact; then out to the water's height.
  let position = vec3f(s.whole - params.eye) + (s.fraction - params.eyeFraction) + flowed
    + (vec3f(s.whole) + s.fraction + flowed) * (s.z / R);
  let scale = params.focal / dot(position, params.forward);
  let screen = 0.5 * vec2f(params.width, params.height) + scale * vec2f(dot(position, params.right), -dot(position, params.up));
  // Equations 5 to 7.
  let live = s.stopped < 0.0;
  var weight = min((select(s.stopped, params.now, live) - s.born) / FADE, 1.0);
  if (!live) { weight *= max(s.stopped - params.now + FADE, 0.0) / FADE; }
  sprites[n] = Sprite(screen, weight, s.uv.x, position, s.uv.y);

  let r = params.radius;
  let size = params.cell;
  let rows = ceil(params.height / size);
  let low = vec2i(max(floor((screen - r) / size), vec2f(0.0)));
  let high = vec2i(min(floor((screen + r) / size), vec2f(f32(params.columns), rows) - 1.0));
  for (var j = low.y; j <= high.y; j++) {
    for (var i = low.x; i <= high.x; i++) {
      // Cells the disk does not reach would waste their few places.
      let near = max(max(vec2f(f32(i), f32(j)) * size - screen, screen - vec2f(f32(i + 1), f32(j + 1)) * size), vec2f(0.0));
      if (dot(near, near) >= r * r) { continue; }
      let base = (u32(j) * params.columns + u32(i)) * params.perCell;
      if (base + params.perCell > arrayLength(&cells)) { continue; }
      // The list keeps the oldest sprites in order, whatever order they arrive
      // in: each place holds the largest ~index seen and passes the others on.
      var carry = ~n;
      for (var k = 0u; k < params.perCell; k++) {
        let held = atomicMax(&cells[base + k], carry);
        if (held == 0u) { break; }
        carry = min(held, carry);
      }
    }
  }
}
