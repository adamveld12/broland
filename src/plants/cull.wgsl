// Sorts the instances near the camera into one indirect draw per species and
// level of detail: count, lay the lists out, fill them. common.wgsl is prepended.

struct Cull {
  right: vec4f,   // w: horizontal tangent of the view
  up: vec4f,      // w: vertical tangent
  forward: vec4f, // w: metres to which trees cast leafy shadows
}

struct Draw {
  indexCount: u32,
  instanceCount: u32,
  firstIndex: u32,
  baseVertex: u32,
  firstInstance: u32,
}

@group(0) @binding(0) var<uniform> cull: Cull;
@group(0) @binding(1) var<storage, read_write> counts: array<atomic<u32>, 576>;
@group(0) @binding(2) var<storage, read_write> list: array<u32>;
@group(0) @binding(3) var<storage, read_write> bases: array<u32, 576>;
@group(0) @binding(4) var<storage, read_write> draws: array<Draw, 576>;

@group(1) @binding(2) var<storage, read> instances: array<u32>;
// x: cell slot, y: instances in it that may show.
@group(1) @binding(3) var<storage, read> jobs: array<vec2u>;

override TREES: bool;
override FILL: bool;

fn add(bin: u32, instance: u32) {
  let at = atomicAdd(&counts[bin], 1u);
  if (FILL && at < draws[bin].instanceCount) { list[bases[bin] + at] = instance; }
}

@compute @workgroup_size(64)
fn sort(@builtin(global_invocation_id) id: vec3u) {
  let job = jobs[id.y];
  if (id.x >= job.y) { return; }
  let instance = job.x * CAPACITY + id.x;
  let w = instance * 5u;
  let place = bitcast<vec4f>(vec4u(instances[w], instances[w + 1u], instances[w + 2u], instances[w + 3u]));
  let look = unpack4x8unorm(instances[w + 4u]);
  let plant = plant_at(instance, place, look);
  if (plant.grow <= 0.0) { return; }
  let id3 = species_of(look) * 3u;
  let shape = flora.species[id3 / 3u].size;
  // Near trees cast shadows into view from outside it.
  if (TREES && plant.distance < cull.forward.w) { add(id3 + 2u, instance); }

  let radius = (shape.x + shape.y) * max(plant.wide, plant.tall);
  let p = plant.base + plant.up * (0.5 * shape.x * plant.tall);
  let depth = dot(p, cull.forward.xyz);
  if (depth < -radius
    || abs(dot(p, cull.right.xyz)) > depth * cull.right.w + radius * (1.0 + cull.right.w)
    || abs(dot(p, cull.up.xyz)) > depth * cull.up.w + radius * (1.0 + cull.up.w)) { return; }
  let middle = level_change(plant.distance, shape.z);
  if (middle < 1.0) { add(id3, instance); }
  if (middle > 0.0 && level_change(plant.distance, shape.w) < 1.0) { add(id3 + 1u, instance); }
}

@compute @workgroup_size(1)
fn layout_lists() {
  var base = 0u;
  for (var bin = 0u; bin < 576u; bin++) {
    let count = min(atomicLoad(&counts[bin]), arrayLength(&list) - base);
    bases[bin] = base;
    draws[bin].instanceCount = count;
    base += count;
    atomicStore(&counts[bin], 0u);
  }
}
