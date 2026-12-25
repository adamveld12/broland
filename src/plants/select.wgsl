// Culls single trees into one list, a segment per indirect draw: first those
// large enough for the full shader, then the small ones in rings by distance,
// so that the near are there to reject the far early. common.wgsl is prepended.

struct Select {
  right: vec4f,   // w: horizontal tangent of the view
  up: vec4f,      // w: vertical tangent
  forward: vec4f, // w: angle one pixel covers
  start: vec4u,   // where each segment begins in the list
  room: vec4u,    // and the entries it holds
}

@group(0) @binding(0) var<uniform> camera: Select;
@group(0) @binding(1) var<storage, read_write> counts: array<atomic<u32>, 4>;
@group(0) @binding(2) var<storage, read_write> list: array<u32>;
@group(0) @binding(3) var<storage, read_write> draws: array<vec4u, 4>; // y: instances

@group(1) @binding(2) var<storage, read> instances: array<u32>;
// x: cell slot, y: instances in it.
@group(1) @binding(3) var<storage, read> jobs: array<vec2u>;

// Trees whose sphere has a radius of fewer pixels take the cheap shader, and
// those under the second are left out.
const SMALL = 5.0;
const UNSEEN = 0.5;
// Ground turned this far from the eye hides what stands on it behind its crest.
const TURNED = 0.25;
// Metres at which the second and third ring of small trees begin.
const RINGS = vec2f(2300.0, 3300.0);

@compute @workgroup_size(64)
fn pick(@builtin(global_invocation_id) id: vec3u) {
  let job = jobs[id.y];
  if (id.x >= job.y) { return; }
  let instance = job.x * CAPACITY + id.x;
  let w = instance * 5u;
  let look = unpack4x8unorm(instances[w + 4u]);
  let species = species_of(look);
  let shape = flora.species[species].shape;
  if (shape.w < 0.0) { return; }

  let cell = cells.list[job.x];
  let place = bitcast<vec4f>(vec4u(instances[w], instances[w + 1u], instances[w + 2u], instances[w + 3u]));
  let base = vec3f(cell.whole - cells.eye) + (cell.fraction - cells.eyeFraction) + place.xyz;
  let distance = length(base);
  // Thinned towards the range as the vertex shader does it.
  if ((1.0 - smoothstep(0.75 * cells.range, cells.range, distance)) * 1.25 <= look.z) { return; }
  // Nearer trees are drawn from their meshes.
  let fade = level_change(distance, flora.species[species].size.w);
  if (fade <= 0.0 || dot(cell.normal.xyz, base) > TURNED * distance) { return; }

  let radius = shape.y * place.w;
  let p = base + cell.up.xyz * (shape.x * place.w);
  let depth = dot(p, camera.forward.xyz);
  if (depth < -radius
    || abs(dot(p, camera.right.xyz)) > depth * camera.right.w + radius * (1.0 + camera.right.w)
    || abs(dot(p, camera.up.xyz)) > depth * camera.up.w + radius * (1.0 + camera.up.w)) { return; }
  let pixels = radius / (distance * camera.forward.w);
  if (pixels < UNSEEN) { return; }

  // Each tree changes shader at its own size, so that no edge between the two shows.
  var segment = 0u;
  if (fade >= 1.0 && pixels < SMALL * (0.75 + 0.5 * look.x)) {
    segment = 1u + u32(distance > RINGS.x) + u32(distance > RINGS.y);
  }
  let at = atomicAdd(&counts[segment], 1u);
  if (at < camera.room[segment]) { list[camera.start[segment] + at] = instance; }
}

@compute @workgroup_size(4)
fn finish(@builtin(local_invocation_id) id: vec3u) {
  draws[id.x].y = min(atomicLoad(&counts[id.x]), camera.room[id.x]);
}
