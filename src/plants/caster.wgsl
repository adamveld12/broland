// Depth of trees in one shadow cascade: each a quad in the view nearest to the
// sun's, at the depth of its far side so that its lit side stays outside the
// caster (section 5 of Bruneton and Neyret 2012). common.wgsl and tree.wgsl are
// prepended.

@group(0) @binding(0) var<uniform> viewProj: mat4x4f;

// Trees drawn thinned are widened to shade as much ground.
override WIDEN = 1.0;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  // Clip depth per radius towards the eye of the view.
  @location(1) @interpolate(flat) rise: f32,
  @location(2) @interpolate(flat) layer: u32,
  @location(3) @interpolate(flat) lod: f32,
}

@vertex
fn vs(
  @builtin(vertex_index) corner: u32,
  @builtin(instance_index) instance: u32,
  @location(3) place: vec4f,
  @location(4) look: vec4f,
) -> Varyings {
  let plant = plant_at(instance, place, look);
  let species = u32(look.w * 255.0 + 0.5);
  let shape = tree_data.species[species];
  let axes = mat3x3f(plant.a, plant.up, plant.b);
  let sun = vec3f(viewProj[0].z, viewProj[1].z, viewProj[2].z);
  let lit = tree_blend(normalize(sun) * axes);
  var view = lit.views.x;
  if (lit.weights.y > max(lit.weights.x, lit.weights.z)) { view = lit.views.y; }
  if (lit.weights.z > max(lit.weights.x, lit.weights.y)) { view = lit.views.z; }

  let extent = tree_data.extents[species * 64u + view];
  let at = vec2f(select(-extent.z, extent.x, (corner & 1u) != 0u), select(-extent.w, extent.y, corner > 1u));
  let right = tree_data.basis[view * 2u].xyz;
  let toEye = tree_data.basis[view * 2u + 1u].xyz;
  let radius = shape.y * plant.size * WIDEN;
  let world = plant.base + plant.up * (shape.x * plant.size) + axes * (right * at.x + cross(toEye, right) * at.y) * radius;

  var out: Varyings;
  out.position = viewProj * vec4f(world, 1.0);
  out.uv = vec2f(at.x, -at.y) * 0.5 + 0.5;
  out.rise = (viewProj * vec4f(axes * toEye * radius, 0.0)).z;
  out.layer = species * 64u + view;
  // Metres per texel of the map and of the view, which spans 128 texels.
  let mapTexel = 2.0 / (2048.0 * length(vec3f(viewProj[0].x, viewProj[1].x, viewProj[2].x)));
  out.lod = max(log2(mapTexel * 64.0 / radius), 0.0);
  return out;
}

@fragment
fn fs(in: Varyings) -> @builtin(frag_depth) f32 {
  let texel = tree_fetch(in.uv, in.layer, in.lod);
  if (texel.a < 0.45) { discard; }
  // Stored depth d is -1 + 2 d radii behind the centre plane.
  return in.position.z - in.rise * (2.0 * texel.g / texel.a - 1.0);
}
