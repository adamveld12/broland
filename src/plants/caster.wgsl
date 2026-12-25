// Depth of trees in one shadow cascade. common.wgsl is prepended.

@group(0) @binding(0) var<uniform> viewProj: mat4x4f;

// Narrower than the drawn crown, so that its sunlit side stays outside the caster.
const WIDTH = 0.8;

@vertex
fn vs(
  @builtin(instance_index) instance: u32,
  @location(0) position: vec3f,
  @location(3) place: vec4f,
  @location(4) look: vec4f,
) -> @builtin(position) vec4f {
  let plant = plant_at(instance, place, look);
  if (plant.grow <= 0.0) { return vec4f(0.0, 0.0, -1.0, 1.0); }
  let side = plant.wide * WIDTH;
  let world = plant.base + plant.a * (position.x * side) + plant.up * (position.y * plant.tall) + plant.b * (position.z * side);
  return viewProj * vec4f(world, 1.0);
}
