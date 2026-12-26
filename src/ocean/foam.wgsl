// Where the chop folds the two longest grids, after the transforms: the
// derivatives of the horizontal displacement, and the foam left where the
// second grid breaks. The Ocean class substitutes the ${...} constants. Writes
// the layers after the transforms' five:
//   5: dDx/dx, dDy/dy, dDx/dy of grid 2; foam
//   6: the same derivatives of grid 1
// The foam only fades what broke in the last seconds, and drifts with the wind:
// its texels are in a frame that moves with that drift.

struct Params {
  head: array<vec4f, 2>,
  // z: grid side
  grid: array<vec4f, 4>,
  rest: array<vec4f, ${TRAINS} + 3>,
  // x: breaking threshold, y: wind speed, z: spread of grid 2's folding, w: of grid 1's
  foam: vec4f,
  // xy: drift in sides of grid 1, z: share of the foam kept, w: lift of the mean height
  drift: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;
// Layers 3 and 4 of the waves: the horizontal displacements.
@group(0) @binding(1) var chop: texture_2d_array<f32>;
@group(0) @binding(2) var<storage, read_write> foam: array<f32>;
@group(0) @binding(3) var folds: texture_storage_2d_array<rgba16float, write>;

const N = ${N}u;

// dDx/dx, dDy/dy and dDx/dy of grid 1 or 2 (0 or 1 here).
fn derivatives(at: vec2u, grid: u32) -> vec3f {
  let left = textureLoad(chop, (at + vec2u(N - 1u, 0u)) % N, 0, 0);
  let right = textureLoad(chop, (at + vec2u(1u, 0u)) % N, 0, 0);
  let down = textureLoad(chop, (at + vec2u(0u, N - 1u)) % N, 0, 0);
  let up = textureLoad(chop, (at + vec2u(0u, 1u)) % N, 0, 0);
  let x = select(right.xy - left.xy, right.zw - left.zw, grid == 1u);
  let y = select(up.xy - down.xy, up.zw - down.zw, grid == 1u);
  return vec3f(x.x, y.y, 0.5 * (x.y + y.x)) * (0.5 * f32(N) / params.grid[grid].z);
}

@compute @workgroup_size(8, 8)
fn fold(@builtin(global_invocation_id) id: vec3u) {
  let texel = id.y * N + id.x;
  let drifted = (id.xy + vec2u(round(params.drift.xy * f32(N)))) % N;
  let d = derivatives(drifted, 1u);
  let folding = (1.0 - ((1.0 + d.x) * (1.0 + d.y) - d.z * d.z)) / max(params.foam.z, 1e-3);
  let breaking = smoothstep(params.foam.x - 0.25, params.foam.x + 0.25, folding);
  let left = max(foam[texel] * params.drift.z, breaking);
  foam[texel] = left;
  textureStore(folds, id.xy, 0, vec4f(derivatives(id.xy, 1u), left));
  textureStore(folds, id.xy, 1, vec4f(derivatives(id.xy, 0u), 0.0));
}
