// Fills a terrain tile from airless_ground, as terrain.wgsl does for a world
// with air: heights at the mesh vertices and their parents, then normals and
// colour at TILE_SPLIT samples a quad. Put airlessCode before it. Also the
// shader that fills the height windows of src/relief.

// Heights: texel (tx, ty) lives at (tx + 2, ty + 2) of the vertex grid, whose
// sample (x, y) is vertex (x, y) - 4. The detail grid's sample (x, y) lies at
// vertex ((x, y) - 3) / SPLIT; texel (tx, ty) at (tx + 1, ty + 1) of it.
const GRID = 73u;
const TEXELS = 69u;
const SPLIT = ${SPLIT}.0;
const FINE_TEXELS = ${TEXELS}u;
const FINE_GRID = FINE_TEXELS + 2u;
// Vertex spacings a crater level's cells span from which its craters are taken
// at the vertices and interpolated between them.
const HOLD = 48.0;
const PAINT_WORDS = 11u;

struct Vertex {
  state: airless_State, // after the held levels
  height: vec2f,
}

@group(0) @binding(1) var<storage, read_write> vertices: array<Vertex>;
@group(0) @binding(2) var heightOut: texture_storage_2d_array<rg32float, write>;
@group(0) @binding(3) var albedoOut: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(4) var normalOut: texture_storage_2d_array<rgba8snorm, write>;
@group(0) @binding(5) var coverOut: texture_storage_2d_array<rgba8unorm, write>;
// x: height; yzw: colour.
@group(0) @binding(6) var<storage, read_write> fine: array<vec4f>;
// Of every vertex at both levels of detail: see paint-grid.ts. The first two
// words are the offset and calm.
@group(0) @binding(7) var<storage, read> paint_words: array<f32>;

// Direction of a grid vertex minus the centre direction, without cancellation.
fn directionDelta(vertex: vec2f) -> vec3f {
  let a = (vertex - 32.0) * airless.quad;
  let d = a.x * airless.faceU + a.y * airless.faceV;
  let l = airless.centerLength;
  let q = 2.0 * dot(airless.center, d) / l + dot(d, d) / (l * l);
  let s = sqrt(1.0 + q);
  return d / (l * s) - airless.center * (q / (s * (1.0 + s)));
}

// The crater levels, from the largest, that the vertices hold.
fn held_levels() -> i32 {
  let count = i32(floor(log2(airless_LARGEST_CELL / (HOLD * airless.spacing)))) + 1;
  // The two largest share their noise with airless_start, so both or neither.
  return select(min(count, airless_LEVELS), 0, count < 2);
}

fn painted(height: f32, off: f32, calm: f32) -> f32 {
  return clamp(height * (1.0 - calm) + off, airless_MIN_HEIGHT, airless_MAX_HEIGHT);
}

// Offset and calm at a vertex, at level of detail `lod`.
fn paint_at(vertex: vec2u, lod: u32) -> vec2f {
  if (airless.painted == 0u) { return vec2f(0.0); }
  let at = ((vertex.y * GRID + vertex.x) * 2u + lod) * PAINT_WORDS;
  return vec2f(paint_words[at], paint_words[at + 1u]);
}

@compute @workgroup_size(8, 8)
fn vertex_grid(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= GRID || id.y >= GRID) { return; }
  let spacings = vec2f(airless.spacing, airless.parentSpacing);
  let delta = directionDelta(vec2f(id.xy) - 4.0);
  let held = held_levels();
  airless_start(delta, spacings);
  airless_craters(delta, spacings, 0, held);
  let state = airless_state;
  airless_craters(delta, spacings, held, airless_LEVELS);
  let h = airless_finish().height;
  let own = paint_at(id.xy, 0u);
  let parent = paint_at(id.xy, 1u);
  vertices[id.y * GRID + id.x] = Vertex(state, vec2f(painted(h.x, own.x, own.y), painted(h.y, parent.x, parent.y)));
}

fn parentAt(g: vec2u) -> f32 {
  return vertices[g.y * GRID + g.x].height.y;
}

// The height texture: what the mesh is made of.
@compute @workgroup_size(8, 8)
fn mesh(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= TEXELS || id.y >= TEXELS) { return; }
  let g = id.xy + 2u;
  let height = vertices[g.y * GRID + g.x].height.x;

  // The parent has a vertex on every even texel. Elsewhere its mesh is linear
  // along a grid edge, or along the diagonal from (0,1) to (1,0).
  let odd = id.xy & vec2u(1u);
  var parent = parentAt(g);
  if (airless.parentSpacing == airless.spacing) {
    parent = height; // root tiles have no parent
  } else if (odd.x == 1u && odd.y == 1u) {
    parent = 0.5 * (parentAt(g + vec2u(1u, 0u) - vec2u(0u, 1u)) + parentAt(g + vec2u(0u, 1u) - vec2u(1u, 0u)));
  } else if (odd.x == 1u) {
    parent = 0.5 * (parentAt(g - vec2u(1u, 0u)) + parentAt(g + vec2u(1u, 0u)));
  } else if (odd.y == 1u) {
    parent = 0.5 * (parentAt(g - vec2u(0u, 1u)) + parentAt(g + vec2u(0u, 1u)));
  }
  textureStore(heightOut, id.xy, airless.slot, vec4f(height, parent, 0.0, 0.0));
}

// Catmull-Rom weights of the four samples around a point `t` of the way from the
// second to the third.
fn cubic(t: f32) -> vec4f {
  let t2 = t * t;
  let t3 = t2 * t;
  return 0.5 * vec4f(-t3 + 2.0 * t2 - t, 3.0 * t3 - 5.0 * t2 + 2.0, -3.0 * t3 + 4.0 * t2 + t, t3 - t2);
}

// Height and colour of every detail sample: what the vertices hold interpolated
// between them, the finer levels worked out here.
@compute @workgroup_size(8, 8)
fn detail(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= FINE_GRID || id.y >= FINE_GRID) { return; }
  let spacings = vec2f(airless.spacing / SPLIT);
  let vertex = (vec2f(id.xy) - 3.0) / SPLIT;
  let delta = directionDelta(vertex);
  let held = held_levels();
  // Vertex (-4, -4) is the first of the grid; `first` is the one below and left.
  let first = vec2u(floor(vertex) + 3.0);
  let wx = cubic(fract(vertex.x));
  let wy = cubic(fract(vertex.y));
  if (held > 0) {
    var state: airless_State;
    for (var j = 0u; j < 4u; j++) {
      for (var i = 0u; i < 4u; i++) {
        let at = vertices[(first.y + j) * GRID + first.x + i].state;
        state.a += wx[i] * wy[j] * at.a;
        state.b += wx[i] * wy[j] * at.b;
      }
    }
    airless_state = state;
  } else {
    airless_start(delta, spacings);
  }
  airless_craters(delta, spacings, held, airless_LEVELS);
  let ground = airless_finish();
  var paint = vec2f(0.0);
  if (airless.painted != 0u) {
    for (var j = 0u; j < 4u; j++) {
      for (var i = 0u; i < 4u; i++) {
        paint += wx[i] * wy[j] * paint_at(first + vec2u(i, j), 0u);
      }
    }
  }
  fine[id.y * FINE_GRID + id.x] = vec4f(painted(ground.height.x, paint.x, saturate(paint.y)), ground.colour);
}

@compute @workgroup_size(8, 8)
fn shade(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= FINE_TEXELS || id.y >= FINE_TEXELS) { return; }
  let g = id.xy + 1u;
  let at = g.y * FINE_GRID + g.x;
  let vertex = (vec2f(id.xy) - 2.0) / SPLIT;
  let dir = airless.center + directionDelta(vertex);
  let step = 1.0 / SPLIT;
  let deltaU = directionDelta(vertex + vec2f(step, 0.0)) - directionDelta(vertex - vec2f(step, 0.0));
  let deltaV = directionDelta(vertex + vec2f(0.0, step)) - directionDelta(vertex - vec2f(0.0, step));
  let e = fine[at + 1u].x;
  let w = fine[at - 1u].x;
  let n = fine[at + FINE_GRID].x;
  let s = fine[at - FINE_GRID].x;
  let du = deltaU * (body_RADIUS + 0.5 * (e + w)) + dir * (e - w);
  let dv = deltaV * (body_RADIUS + 0.5 * (n + s)) + dir * (n - s);

  textureStore(albedoOut, id.xy, airless.slot, vec4f(fine[at].yzw, 0.95));
  textureStore(normalOut, id.xy, airless.slot, vec4f(normalize(cross(du, dv)), 0.0));
  // No crowns; all gravel, which is the one close detail of src/terrain without
  // grass or rock in it; neither cracked nor littered.
  textureStore(coverOut, id.xy, airless.slot, vec4f(0.0, 0.0, 0.0, 0.5));
}

// src/relief: fills rows of one height window at the window's spacing. The
// uniform holds the window's square of samples.

struct relief_Fill {
  row: u32,
  slot: u32,
  side: u32, // texels a side
}
@group(0) @binding(8) var<uniform> relief_fill: relief_Fill;
// x: height; y: the sky openness, filled by march.wgsl.
@group(0) @binding(9) var<storage, read_write> relief_texels: array<vec2f>;
// Of every texel: the painted offset and calm as floats, then biome shares.
@group(0) @binding(10) var<storage, read> relief_paint: array<array<u32, 5>>;

@compute @workgroup_size(8, 8)
fn relief_heights(@builtin(global_invocation_id) id: vec3u) {
  let texel = vec2u(id.x, id.y + relief_fill.row);
  if (any(texel >= vec2u(relief_fill.side))) { return; }
  let at = texel.y * relief_fill.side + texel.x;
  // directionDelta() measures from vertex 32, the middle of a tile.
  let vertex = vec2f(texel) + 0.5 - 0.5 * f32(relief_fill.side) + 32.0;
  let height = airless_ground(directionDelta(vertex), vec2f(airless.spacing)).height.x;
  let off = bitcast<f32>(relief_paint[at][0]);
  let calm = bitcast<f32>(relief_paint[at][1]);
  relief_texels[relief_fill.slot * relief_fill.side * relief_fill.side + at] = vec2f(painted(height, off, calm), 1.0);
}
