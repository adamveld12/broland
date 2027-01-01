// The Terrain class prepends `Frame`, `frame`, shade_surface(), waves.wgsl,
// which has water_displace(), water_shade() and WATER_BED_DEPTH, and
// src/roads/setts.wgsl.

struct Corner {
  // At sea level, surface axes: whole metres and the rest.
  whole: vec3i,
  norm: f32, // of the cube point
  fraction: vec3f,
}

struct Tile {
  corner: array<Corner, 4>, // order 00 10 01 11
  level: u32,
  quadrant: vec2u,
}

@group(1) @binding(0) var<storage, read> tiles: array<Tile>;
@group(1) @binding(1) var heightTex: texture_2d_array<f32>;
@group(1) @binding(2) var albedoTex: texture_2d_array<f32>;
@group(1) @binding(3) var normalTex: texture_2d_array<f32>;
@group(1) @binding(4) var linearClamp: sampler;

struct Detail {
  // Camera position in surface axes: whole metres and the rest.
  cell: vec3i,
  fraction: vec3f,
  // Metres to which trees are drawn one by one.
  treeRange: f32,
  // Height of the ground under the camera.
  ground: f32,
  // For paving_metres(), all of the camera: cos and sin of its longitude,
  // metres from the axis, metres north of its band's south edge.
  paveAxis: vec4f,
  // cos and sin of its latitude, metres from the centre, metres north of the
  // equator within a period.
  paveNorth: vec4f,
  // Of the band south of the camera's, its own and the one north: metres east
  // within a period, and metres of a radian of longitude.
  paveBands: array<vec4f, 3>,
  // Per level: morph start, morph end, skirt depth.
  levels: array<vec4f, ${LEVELS}>,
}
@group(1) @binding(5) var<uniform> detail: Detail;
@group(1) @binding(6) var coverTex: texture_2d_array<f32>;
// Per instance: record in `tiles` (13 bits), parent slot (11), fade (5): frames
// of fading left, or 31 for a stand-in that reads its parent's tile. A record's
// index over 5 is its slot.
@group(1) @binding(7) var<storage, read> draws: array<u32>;
// The close detail's noise with mipmaps: see grain.ts.
@group(1) @binding(8) var grainTex: texture_2d<f32>;
@group(1) @binding(9) var grainSampler: sampler;
// Ruts in soft ground. 0: none; 1: the plain mesh, which leaves the patch open; 2: the patch.
override TRACKS: u32 = 0u;
// For tiles with no ground below sea level: the sea's shading is compiled out,
// which spares about half the terrain's GPU time, as it is large.
override LAND: bool = false;
// What the debug HUD shows as wireframe instead: 1 the land, 2 the water.
override HIDE: u32 = 0u;
// Patch quads per side of a mesh quad.
const SUB = ${SUB}u;

// Ground below 0 is under water; without a sea it is ground like any other.
const SEA = ${SEA};

const FADE_FRAMES = 15.0;

const R = body_RADIUS;
// The stones' pattern repeats after this many metres: whole numbers of setts,
// courses and noise cells.
const PAVE_PERIOD = ${PAVE_PERIOD};
// Metres of latitude over which courses share one length of a parallel.
const PAVE_BAND = ${PAVE_BAND};
// How strong the pebbles of bare gravel show: less where it is mostly dust.
const LOOSE = ${LOOSE};
// Metres by which the close relief has faded out.
const CLOSE_END = ${CLOSE_END}.0;
const QUADS = ${QUADS};
// Albedo, normal and cover: texels per side and per mesh quad, and the border.
const TEXELS = ${TEXELS}.0;
const SPLIT = ${SPLIT}.0;
const BORDER = 0.5 * (TEXELS - 1.0 - f32(QUADS) * SPLIT);
// Most taps along the long axis of a pixel; the border holds their reach.
const MAX_TAPS = 4.0;

struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) vertical: vec3f,
  @location(2) grid: vec2f,
  // raw height (negative under water), morph factor
  @location(3) heightMorph: vec2f,
  @location(4) @interpolate(flat) ids: vec4u,
  // The mesh without waves or terrain height, camera to sea level.
  @location(5) sea: vec3f,
  // Wetness, cm of fresh snow, and how far slow water is frozen over.
  @location(6) weather: vec3f,
  // Of the stones on a close block: their height and how ridged, and the point
  // of the sea-level sphere below, from the camera. None on the plain mesh.
  @location(7) stone: vec2f,
  @location(8) foot: vec3f,
}

fn load_height(v: vec2i, slot: u32) -> vec2f {
  return textureLoad(heightTex, v + 2, slot, 0).rg;
}

// Height of the ground, or of the sea over it.
fn above_sea(height: f32) -> f32 {
  return select(height, max(height, 0.0), SEA);
}

// A tile's corners relative to the camera and their verticals.
struct Patch {
  corner: array<vec3f, 4>,
  normal: array<vec3f, 4>,
  norm: vec4f,
}

fn patch_of(record: u32) -> Patch {
  var out: Patch;
  for (var i = 0; i < 4; i++) {
    let c = tiles[record].corner[i];
    // Whole metres apart first, which is exact.
    out.corner[i] = vec3f(c.whole - detail.cell) + (c.fraction - detail.fraction);
    out.normal[i] = (vec3f(c.whole) + c.fraction) / R;
    out.norm[i] = c.norm;
  }
  return out;
}

struct SpherePoint {
  base: vec3f,
  // Interpolated corner verticals; `position` of height h is base + m * ((h + sag) / k).
  m: vec3f,
  k: f32,
  sag: f32,
}

// Proland's spherical deformation.
fn sphere_point(t: Patch, f: vec2f) -> SpherePoint {
  var a = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * t.norm;
  a /= a.x + a.y + a.z + a.w;
  var base = vec3f(0.0);
  var m = vec3f(0.0);
  var corner = t.corner;
  var normal = t.normal;
  for (var i = 0; i < 4; i++) {
    base += a[i] * corner[i];
    m += a[i] * normal[i];
  }
  // 1 - |m| from corner differences: subtracting |m| from 1 in f32 would be wrong by 0.4 m.
  var e = 0.0;
  for (var i = 0; i < 3; i++) {
    for (var j = i + 1; j < 4; j++) {
      let d = (corner[i] - corner[j]) / R;
      e += a[i] * a[j] * dot(d, d);
    }
  }
  let k = sqrt(1.0 - e);
  return SpherePoint(base, m, k, R * e / (1.0 + k));
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Varyings {
  // The outermost ring of the grid repeats the edge vertices, lowered, as a skirt.
  return mesh_vertex(instance, vec2i(i32(vertex % (QUADS + 3u)), i32(vertex / (QUADS + 3u))) - 1);
}

// A vertex of a patch quad: on the mesh's own triangle, sunk into the ruts.
@vertex
fn vs_patch(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Varyings {
  let word = tracks_quads[instance];
  let draw = word & 2047u;
  let quad = vec2i(i32((word >> 11u) & 63u), i32((word >> 17u) & 63u));
  let f = vec2f(f32(vertex % (SUB + 1u)), f32(vertex / (SUB + 1u))) / f32(SUB);
  // A mesh quad's triangles meet along (1,0)-(0,1).
  let upper = f.x + f.y > 1.0;
  let w = select(vec3f(1.0 - f.x - f.y, f.x, f.y), vec3f(1.0 - f.y, f.x + f.y - 1.0, 1.0 - f.x), upper);
  let corners = array<vec2i, 2>(quad + select(vec2i(0), vec2i(1, 0), upper), quad + select(vec2i(1, 0), vec2i(1, 1), upper));
  var out = mesh_vertex(draw, corners[0]);
  let b = mesh_vertex(draw, corners[1]);
  let c = mesh_vertex(draw, quad + vec2i(0, 1));
  out.offset = w.x * out.offset + w.y * b.offset + w.z * c.offset;
  out.vertical = w.x * out.vertical + w.y * b.vertical + w.z * c.vertical;
  out.grid = w.x * out.grid + w.y * b.grid + w.z * c.grid;
  out.heightMorph = w.x * out.heightMorph + w.y * b.heightMorph + w.z * c.heightMorph;
  out.sea = w.x * out.sea + w.y * b.sea + w.z * c.sea;
  out.weather = w.x * out.weather + w.y * b.weather + w.z * c.weather;
  out.stone = stones_of(draws[draw], corners[0], corners[1], quad + vec2i(0, 1), w);
  out.foot = out.offset - out.vertical * out.heightMorph.x;
  out.offset += out.vertical * raised_at(out.foot, out.stone, out.offset);
  let rim = 1.0 - smoothstep(tracks.radius - 5.0, tracks.radius, tracks_away(out.offset));
  out.offset -= out.vertical * (tracks_sink(out.offset) * rim);
  out.position = frame.viewProj * vec4f(out.offset, 1.0);
  return out;
}

// A vertex of the mesh on draw entry `draw`, without its weather. `ring` is the
// grid position, outside [0, QUADS] on the skirt.
fn mesh_point(draw: u32, ring: vec2i) -> Varyings {
  let record = draw & 8191u;
  let quadrant = tiles[record].quadrant;
  let level = detail.levels[tiles[record].level];
  let t = patch_of(record);
  let g = clamp(ring, vec2i(0), vec2i(i32(QUADS)));
  let skirt = select(0.0, level.z, any(ring != g));
  let f = vec2f(g) / f32(QUADS);
  let at = sphere_point(t, f);

  // The same distance the CPU uses to split, so morph is 1 wherever the parent takes over.
  let dist = length(at.base + at.m * ((detail.ground + at.sag) / at.k));
  let standIn = (draw >> 24u) == 31u;
  // The least morph while the tile fades in.
  let fade = f32(draw >> 24u) / FADE_FRAMES;
  var morph = max(clamp((dist - level.x) / (level.y - level.x), 0.0, 1.0), min(fade, 1.0));

  // The parent mesh: its vertices are the even ones, its quads split along (1,0)-(0,1).
  let odd = g & vec2i(1);
  let step = vec2i(odd.x, -odd.y);
  let slot = record / 5u;
  var own: vec2f;
  // Raw heights of the two parent vertices this one lies between.
  var ends: vec2f;
  if (standIn) {
    // A stand-in: this child's vertices on the parent's mesh.
    let v = vec2i(quadrant * QUADS) + g;
    ends = vec2f(load_height((v - step) / 2, slot).r, load_height((v + step) / 2, slot).r);
    own = vec2f(0.5 * (ends.x + ends.y));
    morph = 1.0;
  } else {
    own = load_height(g, slot);
    ends = vec2f(load_height(g - step, slot).g, load_height(g + step, slot).g);
  }
  let parent = 0.5 * (above_sea(ends.x) + above_sea(ends.y));
  let raw = mix(own.r, own.g, morph);
  // The parent's chord lies this far under the sphere between its vertices.
  let edge = t.corner[1] - t.corner[0];
  let chordSag = f32(odd.x + odd.y) * dot(edge, edge) * 4.0 / (f32(QUADS * QUADS) * 8.0 * R);
  let h = mix(above_sea(own.r), parent, morph) - morph * chordSag - skirt;

  // Waves are not linear between vertices, so a morphing odd vertex blends its
  // own wave with those of its two parent vertices, each evaluated exactly as
  // the coarser neighbour evaluates it.
  let between = select(0.0, morph, any(odd != vec2i(0)));
  let weights = vec3f(1.0 - between, 0.5 * between, 0.5 * between);
  let heights = vec3f(select(raw, own.r, between > 0.0), ends);
  var wave = vec3f(0.0);
  for (var i = 0; i < 3; i++) {
    if (!SEA || weights[i] <= 0.0 || heights[i] >= 0.0) { continue; }
    let to = array<f32, 3>(0.0, -1.0, 1.0)[i];
    let p = sphere_point(t, f + to * vec2f(step) / f32(QUADS));
    wave += weights[i] * water_displace(p.base + p.m * (p.sag / p.k), p.m / p.k, -heights[i]);
  }

  let position = at.base + at.m * ((h + at.sag) / at.k) + wave;
  var out: Varyings;
  out.position = frame.viewProj * vec4f(position, 1.0);
  out.offset = position;
  out.vertical = body_up(at.m / at.k);
  out.grid = vec2f(g);
  out.heightMorph = vec2f(raw, morph);
  out.ids = vec4u(slot, (draw >> 13u) & 2047u, quadrant);
  out.sea = at.base + at.m * ((at.sag - morph * chordSag) / at.k);
  return out;
}

// As src/rivers freezes a slow river seen from afar.
fn weather_at(position: vec3f, vertical: vec3f, height: f32) -> vec3f {
  return vec3f(sky_weather(position), smoothstep(0.5, 2.5, -precip_temperature(normalize(vertical), height) - 3.0));
}

fn mesh_vertex(instance: u32, ring: vec2i) -> Varyings {
  var out = mesh_point(draws[instance], ring);
  out.weather = weather_at(out.offset, out.vertical, out.heightMorph.x);
  return out;
}

// Close relief: near tiles are drawn as blocks of BLOCK mesh quads a side,
// each quad cut into `sub` by `sub`, and the vertices raised by the shapes
// that ground_detail() lights. Two words a block: its tile's draw entry, then
// its column and row (2 bits each), log2 of `sub` (3), for its west, east,
// south and north edges how many times coarser the block beyond is (log2, 3
// each).
const BLOCK = 16;

// The stones of src/planet/stones.ts over a point of the sea-level sphere from
// the camera, `away` metres off: their height in w and its slope in xyz. The
// finer shapes give way to their mean where vertices are too far apart, and all
// of them fade out where the blocks end. `fine` scales the finest, which
// collision leaves out.
fn stone_field(foot: vec3f, stone: vec2f, away: f32, fine: f32) -> vec4f {
  let far = stone.x * (1.0 - smoothstep(CLOSE_END - 30.0, CLOSE_END, away));
  if (far <= 0.0) { return vec4f(0.0); }
  let weight = vec3f(1.0, 1.0 - smoothstep(25.0, 35.0, away), 1.0 - smoothstep(8.0, 11.0, away));
  let share = vec3f(0.6, 0.28, 0.12 * fine);
  var sum = vec4f(0.0);
  for (var i = 0; i < 3; i++) {
    let mean = mix(0.5, 0.4, stone.y);
    if (weight[i] <= 0.0) {
      sum.w += share[i] * mean;
      continue;
    }
    let n = detail_noise(foot, 1 << u32(i));
    let sharp = 1.0 - abs(n.x);
    sum.w += share[i] * mix(mean, mix(0.5 + 0.5 * n.x, sharp * sharp, stone.y), weight[i]);
    sum += vec4f(share[i] * weight[i] * mix(0.5, -2.0 * sharp * sign(n.x), stone.y) * n.yzw, 0.0);
  }
  return far * sum;
}

// The stones at the corners of a mesh triangle, interpolated.
fn stones_of(draw: u32, a: vec2i, b: vec2i, c: vec2i, w: vec3f) -> vec2f {
  let slot = (draw & 8191u) / 5u;
  return w.x * textureLoad(heightTex, a + 2, slot, 0).ba + w.y * textureLoad(heightTex, b + 2, slot, 0).ba
    + w.z * textureLoad(heightTex, c + 2, slot, 0).ba;
}

// Ruts press the finest stones flat, down to the ground that wheels stand on.
fn raised_at(foot: vec3f, stone: vec2f, point: vec3f) -> f32 {
  var fine = 1.0;
  if (TRACKS != 0u) { fine -= smoothstep(0.0, 0.01, tracks_sink(point)); }
  return stone_field(foot, stone, length(point), fine).w;
}

@vertex
fn vs_block(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Varyings {
  let draw = draws[2u * instance];
  let word = draws[2u * instance + 1u];
  let sub = i32(1u << ((word >> 4u) & 7u));
  let n = BLOCK * sub;
  // The outermost ring repeats the edge vertices: a skirt on the tile's edges.
  let ring = vec2i(i32(vertex % u32(n + 3)), i32(vertex / u32(n + 3))) - 1;
  let at = clamp(ring, vec2i(0), vec2i(n));
  let origin = BLOCK * vec2i(i32(word & 3u), i32((word >> 2u) & 3u));
  let g = vec2f(origin) + vec2f(at) / f32(sub);
  let quad = min(vec2i(g), vec2i(i32(QUADS) - 1));
  let f = g - vec2f(quad);
  // A mesh quad's triangles meet along (1,0)-(0,1).
  let upper = f.x + f.y > 1.0;
  let w = select(vec3f(1.0 - f.x - f.y, f.x, f.y), vec3f(1.0 - f.y, f.x + f.y - 1.0, 1.0 - f.x), upper);
  let a = quad + select(vec2i(0), vec2i(1, 0), upper);
  let b = quad + select(vec2i(1, 0), vec2i(1, 1), upper);
  let c = quad + vec2i(0, 1);
  var out = block_point(draw, g, a, b, c, w);

  // On an edge the block beyond may hold fewer vertices: between them this one
  // lies on its straight line, or a crack would open.
  var edge = -1;
  var along = 0;
  var axis = vec2i(0);
  if (at.x == 0 || at.x == n) { edge = select(1, 0, at.x == 0); along = at.y; axis = vec2i(0, 1); }
  else if (at.y == 0 || at.y == n) { edge = select(3, 2, at.y == 0); along = at.x; axis = vec2i(1, 0); }
  var step_ = 1;
  if (edge >= 0) {
    step_ = 1 << ((word >> (7u + 3u * u32(edge))) & 7u);
  }
  // Both edges meet at a corner, which every block holds.
  if ((at.x == 0 || at.x == n) && (at.y == 0 || at.y == n)) { step_ = 1; }
  out.foot = out.offset - out.vertical * out.heightMorph.x;
  let past = along % step_;
  // Between two of the coarser block's vertices: where its line starts and ends.
  var low = vec3f(0.0);
  if (past > 0) { low = block_run(draw, axis, f32(past) / f32(sub)); }
  var raised = raised_at(out.foot - low, out.stone, out.offset - low);
  if (past > 0) {
    let high = block_run(draw, axis, f32(step_ - past) / f32(sub));
    raised = mix(raised, raised_at(out.foot + high, out.stone, out.offset + high), f32(past) / f32(step_));
  }
  let record = draw & 8191u;
  let skirt = select(0.0, detail.levels[tiles[record].level].z, any((ring < vec2i(0)) & (g <= vec2f(0.0))) || any((ring > vec2i(n)) & (g >= vec2f(f32(QUADS)))));
  out.offset += out.vertical * (raised - skirt);
  out.position = frame.viewProj * vec4f(out.offset, 1.0);
  out.weather = weather_at(out.offset, out.vertical, out.heightMorph.x);
  return out;
}

// The mesh of `draw` at grid position `g`, which lies in the triangle of the
// vertices `a`, `b` and `c` with weights `w`. On dry land it is worked out once,
// from their three heights: a block has many vertices to a mesh quad, and the
// quad is flat to within nanometres of the sphere. Water moves with its waves,
// which mesh_point() works out at each vertex.
fn block_point(draw: u32, g: vec2f, a: vec2i, b: vec2i, c: vec2i, w: vec3f) -> Varyings {
  let record = draw & 8191u;
  let slot = record / 5u;
  // Height, parent's height, and the stones on them.
  let low = textureLoad(heightTex, a + 2, slot, 0);
  let mid = textureLoad(heightTex, b + 2, slot, 0);
  let high = textureLoad(heightTex, c + 2, slot, 0);
  let stone = w.x * low.ba + w.y * mid.ba + w.z * high.ba;
  if (SEA && min(min(min(low.x, low.y), min(mid.x, mid.y)), min(high.x, high.y)) <= 0.0) {
    var out = mesh_point(draw, a);
    out.stone = stone;
    let second = mesh_point(draw, b);
    let third = mesh_point(draw, c);
    out.offset = w.x * out.offset + w.y * second.offset + w.z * third.offset;
    out.vertical = normalize(w.x * out.vertical + w.y * second.vertical + w.z * third.vertical);
    out.grid = g;
    out.heightMorph = w.x * out.heightMorph + w.y * second.heightMorph + w.z * third.heightMorph;
    out.sea = w.x * out.sea + w.y * second.sea + w.z * third.sea;
    return out;
  }
  let level = detail.levels[tiles[record].level];
  let at = sphere_point(patch_of(record), g / f32(QUADS));
  let dist = length(at.base + at.m * ((detail.ground + at.sag) / at.k));
  let fade = f32(draw >> 24u) / FADE_FRAMES;
  let morph = max(clamp((dist - level.x) / (level.y - level.x), 0.0, 1.0), min(fade, 1.0));
  let own = w.x * low.rg + w.y * mid.rg + w.z * high.rg;
  let h = mix(own.x, own.y, morph);
  var out: Varyings;
  out.stone = stone;
  out.offset = at.base + at.m * ((h + at.sag) / at.k);
  out.vertical = body_up(at.m / at.k);
  out.grid = g;
  out.heightMorph = vec2f(h, morph);
  out.ids = vec4u(slot, (draw >> 13u) & 2047u, tiles[record].quadrant);
  out.sea = at.base + at.m * (at.sag / at.k);
  return out;
}

// The way `quads` mesh quads go along `axis` on the tile of `draw`, from its corners.
fn block_run(draw: u32, axis: vec2i, quads: f32) -> vec3f {
  let record = draw & 8191u;
  let c = tiles[record].corner;
  let to = select(2, 1, axis.x == 1);
  return (vec3f(c[to].whole - c[0].whole) + (c[to].fraction - c[0].fraction)) * (quads / f32(QUADS));
}

// Lattice cells per metre of the three detail octaves.
const PER_METRE = vec3i(1, 4, 20);

fn cell_hash(cell: vec3i) -> f32 {
  var n = bitcast<vec3u>(cell) * vec3u(0x8da6b343u, 0xd8163841u, 0xcb1ab31fu);
  var h = (n.x ^ n.y ^ n.z) * 0x2c1b3c6du;
  h ^= h >> 15u;
  h *= 0x297a2d39u;
  return f32(h >> 8u) / 16777216.0;
}

// Value noise in [-1, 1] (x) and its gradient (yzw) on a lattice of `perMetre` cells fixed to the ground.
fn detail_noise(offset: vec3f, perMetre: i32) -> vec4f {
  // Tilt the lattice off the axes. The rotation is thirds of integers, so whole cells stay exact.
  let v = detail.cell * perMetre;
  let whole = vec3i(dot(vec3i(2, 1, 2), v), dot(vec3i(-2, 2, 1), v), dot(vec3i(-1, -2, 2), v));
  let third = whole / 3;
  let rotation = mat3x3f(2.0, -2.0, -1.0, 1.0, 2.0, -2.0, 2.0, 1.0, 2.0) * (1.0 / 3.0);
  let q = vec3f(whole - 3 * third) / 3.0 + rotation * ((offset + detail.fraction) * f32(perMetre));
  let low = floor(q);
  let c = third + vec3i(low);
  let t = q - low;
  let u = t * t * (3.0 - 2.0 * t);
  let du = 6.0 * t * (1.0 - t);
  let a = cell_hash(c);
  let b = cell_hash(c + vec3i(1, 0, 0));
  let d = cell_hash(c + vec3i(0, 1, 0));
  let e = cell_hash(c + vec3i(1, 1, 0));
  let f = cell_hash(c + vec3i(0, 0, 1));
  let g = cell_hash(c + vec3i(1, 0, 1));
  let h = cell_hash(c + vec3i(0, 1, 1));
  let i = cell_hash(c + vec3i(1, 1, 1));
  let k1 = b - a;
  let k2 = d - a;
  let k3 = f - a;
  let k4 = a - b - d + e;
  let k5 = a - d - f + h;
  let k6 = a - b - f + g;
  let k7 = b + d + f + i - a - e - g - h;
  let value = a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
  let gradient = du * vec3f(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y,
  );
  return vec4f(2.0 * value - 1.0, 2.0 * f32(perMetre) * (gradient * rotation));
}

struct Ground {
  albedo: vec3f,
  normal: vec3f,
}

struct Grain {
  value: f32,
  crease: f32,
  // Change of `value` per metre.
  gradient: vec3f,
}

// Wind ripples on sand, strata on rock walls, cracked mud and salt, litter and
// moss. `sand` and `crust` come from the tile: see the end of its shade pass.
fn ground_material(g: Ground, sand: f32, crust: f32, slope: f32, height: f32, offset: vec3f, footprint: f32) -> Ground {
  var color = g.albedo;
  var normal = g.normal;
  // Ripples 25 cm apart across the north-south wind. Whole metres of the
  // camera position are whole ripples.
  let ripple = sand * (1.0 - smoothstep(0.04, 0.1, footprint)) * (1.0 - smoothstep(0.05, 0.15, slope));
  if (ripple > 0.0) {
    let wander = detail_noise(offset, 1).x;
    let phase = 6.2831853 * fract(4.0 * (detail.fraction.z + offset.z) + 0.9 * wander);
    let along = vec3f(0.0, 0.0, 1.0) - normal * normal.z;
    normal = normalize(normal - along * (0.25 * ripple * cos(phase)));
    color *= 1.0 + 0.1 * ripple * sin(phase);
  }
  // Layers a few decimetres to metres thick in warm rock.
  let wall = smoothstep(0.1, 0.3, slope) * smoothstep(0.09, 0.15, color.r - color.b) * (1.0 - smoothstep(0.3, 1.0, footprint));
  if (wall > 0.0) {
    let band = sin(height * 4.3) * sin(height * 1.7 + 1.0) + 0.5 * sin(height * 9.1) * (1.0 - smoothstep(0.1, 0.3, footprint));
    color *= 1.0 + 0.3 * wall * band;
  }
  let cracked = max(crust, 0.0) * (1.0 - smoothstep(0.05, 0.15, footprint));
  if (cracked > 0.0) {
    let plates = abs(detail_noise(offset, 1).x + 0.3 * detail_noise(offset, 4).x);
    color *= 1.0 - 0.55 * cracked * (1.0 - smoothstep(0.02, 0.12, plates));
  }
  let bare = 1.0 - smoothstep(0.2, 0.35, dot(color, vec3f(0.3, 0.6, 0.1))); // none on snow
  let litter = max(-crust, 0.0) * bare * (1.0 - smoothstep(0.03, 0.12, footprint));
  if (litter > 0.0) {
    let patches = detail_noise(offset, 1).x + 0.5 * detail_noise(offset, 4).x;
    color = mix(color, color * vec3f(1.35, 1.0, 0.7), litter * smoothstep(0.15, 0.5, patches));
    color = mix(color, color * vec3f(0.8, 1.18, 0.75), litter * smoothstep(0.15, 0.5, -patches));
    color *= 1.0 + 0.4 * litter * detail_noise(offset, 20).x;
  }
  return Ground(color, normal);
}

// One octave of the grain, filtered along the pixel. It lies flat on the planes
// of the surface axes, on those most nearly level here: `flat` are their shares.
fn octave_grain(offset: vec3f, dx: vec3f, dy: vec3f, flat: vec3f, perMetre: i32) -> Grain {
  // Whole metres wrap to the texture's period, which keeps the pattern on the ground.
  let q = (vec3f((detail.cell * perMetre) & vec3i(${GRAIN_CELLS} - 1)) + (detail.fraction + offset) * f32(perMetre)) / ${GRAIN_CELLS}.0;
  let s = f32(perMetre) / ${GRAIN_CELLS}.0;
  let slope = ${GRAIN_SLOPE} * f32(perMetre);
  var out: Grain;
  if (flat.x > 0.0) {
    let t = textureSampleGrad(grainTex, grainSampler, q.yz, dx.yz * s, dy.yz * s);
    out.value += flat.x * t.r;
    out.crease += flat.x * t.a;
    out.gradient += flat.x * slope * vec3f(0.0, t.g, t.b);
  }
  if (flat.y > 0.0) {
    let t = textureSampleGrad(grainTex, grainSampler, q.zx, dx.zx * s, dy.zx * s);
    out.value += flat.y * t.r;
    out.crease += flat.y * t.a;
    out.gradient += flat.y * slope * vec3f(t.b, 0.0, t.g);
  }
  if (flat.z > 0.0) {
    let t = textureSampleGrad(grainTex, grainSampler, q.xy, dx.xy * s, dy.xy * s);
    out.value += flat.z * t.r;
    out.crease += flat.z * t.a;
    out.gradient += flat.z * slope * vec3f(t.g, t.b, 0.0);
  }
  return out;
}

struct Classes {
  snow: f32,
  loose: f32,
  rock: f32,
  grass: f32,
  soil: f32,
}

// What the ground is made of, by its colour, for the close detail.
fn ground_classes(albedo: vec3f, slope: f32, gravel: f32, dune: f32) -> Classes {
  let luma = dot(albedo, vec3f(0.3, 0.6, 0.1));
  let snow = smoothstep(0.35, 0.6, luma);
  let grey = 1.0 - smoothstep(0.03, 0.1, albedo.r - albedo.b);
  // Broken stone lies as pebbles, not in the long creases of a rock face.
  let loose = gravel * (1.0 - snow) * LOOSE;
  // Without a sea the sand is dark and grey as rock, on slopes too.
  let rock = max(smoothstep(0.06, 0.2, slope), grey * (1.0 - smoothstep(-0.01, 0.01, albedo.g - albedo.r))) * (1.0 - snow) * (1.0 - gravel) * (1.0 - dune);
  let grass = smoothstep(-0.05, 0.0, albedo.g - albedo.r) * (1.0 - snow) * (1.0 - rock) * (1.0 - gravel);
  let soil = max(1.0 - snow - rock - grass - gravel * (1.0 - snow), 0.0) * (1.0 - 0.7 * dune);
  return Classes(snow, loose, rock, grass, soil);
}

// An octave of the close detail at a point: the value and its slope.
fn shaped_detail(offset: vec3f, perMetre: i32, rock: f32) -> vec4f {
  var n = detail_noise(offset, perMetre);
  // Value noise alone reads as blur; steepen it into clumps and pebbles.
  let x2 = n.x * n.x;
  n = vec4f(n.x * (1.875 - 1.25 * x2 + 0.375 * x2 * x2), n.yzw * 1.875 * (1.0 - x2) * (1.0 - x2));
  // Rock creases where the noise crosses zero.
  let crease = vec4f(1.0 - 2.0 * abs(n.x), -2.0 * sign(n.x) * n.yzw);
  return mix(n, crease, rock);
}

// Sub-texel variation: features of about 1 m, 25 cm and 5 cm worked out per
// pixel close by, and the first two from the grain texture beyond.
fn ground_detail(albedo: vec3f, normal: vec3f, slope: f32, gravel: f32, dune: f32, up: vec3f, offset: vec3f, dx: vec3f, dy: vec3f,
  footprint: f32) -> Ground {
  let near = 1.0 - smoothstep(30.0, 60.0, length(offset));
  // An octave vanishes before its cells shrink to two pixels.
  let weight = near * (vec3f(1.0) - smoothstep(vec3f(0.2), vec3f(0.5), footprint * vec3f(PER_METRE)));
  // The texture takes over where the noise leaves, until a cell is smaller than
  // a pixel even across the view.
  let across = sqrt(min(dot(dx, dx), dot(dy, dy)));
  let far = (vec2f(1.0) - weight.xy) * (vec2f(1.0) - smoothstep(vec2f(0.5), vec2f(1.0), across * vec2f(PER_METRE.xy)));
  if (weight.x <= 0.0 && far.x <= 0.0) { return Ground(albedo, normal); }

  let k = ground_classes(albedo, slope, gravel, dune);
  let snow = k.snow;
  let loose = k.loose;
  let rock = k.rock;
  let grass = k.grass;
  let soil = k.soil;
  // Per octave: albedo contrast, then bump height in metres.
  let contrast = grass * vec3f(0.25, 0.3, 0.45) + soil * vec3f(0.18, 0.22, 0.25)
    + rock * vec3f(0.3, 0.25, 0.18) + snow * vec3f(0.03, 0.02, 0.02) + loose * vec3f(0.35, 0.35, 0.22);
  let bump = grass * vec3f(0.04, 0.025, 0.012) + soil * vec3f(0.05, 0.022, 0.006)
    + rock * vec3f(0.14, 0.04, 0.008) + snow * vec3f(0.05, 0.004, 0.0) + loose * vec3f(0.03, 0.02, 0.007);

  var shade = 0.0;
  var gradient = vec3f(0.0);
  var coarse = 0.0;
  var flat = pow(abs(up), vec3f(16.0));
  flat = max(flat / (flat.x + flat.y + flat.z) - 0.02, vec3f(0.0));
  flat /= flat.x + flat.y + flat.z;
  for (var octave = 0; octave < 2; octave++) {
    if (far[octave] <= 0.0) { continue; }
    let n = octave_grain(offset, dx, dy, flat, PER_METRE[octave]);
    let value = mix(n.value, n.crease, rock);
    if (octave == 0) { coarse += n.value * far.x; }
    // Weaker than close by: over a whole hillside it would look like noise.
    shade += 0.75 * value * contrast[octave] * far[octave];
    gradient += n.gradient * mix(1.0, -2.0 * sign(n.value), rock) * bump[octave] * far[octave];
  }
  for (var octave = 0; octave < 3; octave++) {
    if (weight[octave] <= 0.0) { break; }
    let n = shaped_detail(offset, PER_METRE[octave], rock);
    if (octave == 0) { coarse += n.x * weight.x; }
    shade += n.x * contrast[octave] * weight[octave];
    gradient += n.yzw * bump[octave] * weight[octave];
  }
  // Metre-wide patches drift between lusher and drier grass.
  var color = albedo * max(1.0 + shade, 0.3);
  color *= 1.0 + grass * coarse * vec3f(0.2, 0.0, -0.15);
  gradient -= normal * dot(gradient, normal);
  return Ground(color, normalize(normal - gradient));
}

// Metres east and north of a point of the ground, fixed to the planet: courses
// follow the parallels. Each band of latitude counts east along its own middle
// parallel, so that no course is sheared. The angles from the camera are small
// enough to be their own tangents.
fn paving_metres(offset: vec3f) -> vec2f {
  let a = detail.paveAxis;
  let n = detail.paveNorth;
  let outward = a.x * offset.x + a.y * offset.y;
  let aside = a.x * offset.y - a.y * offset.x;
  let out = a.z + outward;
  // How much further from the axis than the camera.
  let further = outward + aside * aside / max(length(vec2f(out, aside)) + out, 1.0);
  let north = R * (offset.z * n.x - further * n.y) / (n.z + offset.z * n.y + further * n.x);
  let band = detail.paveBands[i32(clamp(floor((a.w + north) / PAVE_BAND), -1.0, 1.0)) + 1];
  let p = vec2f(band.x + band.y * aside / max(out, 1.0), n.w + north);
  return p - PAVE_PERIOD * floor(p / PAVE_PERIOD);
}

// The stones of src/roads on the ground.
fn paving(albedo: vec3f, normal: vec3f, up: vec3f, offset: vec3f, dx: vec3f, dy: vec3f) -> Ground {
  let east = normalize(vec3f(-up.y, up.x, 0.0));
  let north = cross(up, east);
  // As on roads, the finer of the two footprints, or the stones would vanish
  // along grazing views.
  let f = sqrt((abs(dot(dx, east)) + abs(dot(dy, east))) * (abs(dot(dx, north)) + abs(dot(dy, north))));
  let texel = setts(paving_metres(offset), max(f, 1e-4));
  return Ground(albedo * texel.tint, normalize(normal + east * texel.tilt.x + north * texel.tilt.y));
}

// Metres within which standing water is drawn.
const PUDDLE_RANGE = 60.0;

// Value noise in [0, 1] on a lattice of 4 m cells fixed to the ground.
fn broad_noise(offset: vec3f) -> f32 {
  let q = (vec3f(detail.cell & vec3i(3)) + detail.fraction + offset) * 0.25;
  let low = floor(q);
  let c = (detail.cell >> vec3u(2u)) + vec3i(low);
  let t = q - low;
  let u = t * t * (3.0 - 2.0 * t);
  var sum = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let step = vec3u(i, i >> 1u, i >> 2u) & vec3u(1u);
    let w = select(1.0 - u, u, step == vec3u(1u));
    sum += w.x * w.y * w.z * cell_hash(c + vec3i(step));
  }
  return sum;
}

// Share of a pixel under standing water: it gathers in patches on level,
// soaked ground and spreads as the ground gets wetter.
fn puddle(offset: vec3f, wet: f32, flatness: f32, footprint: f32) -> f32 {
  let may = smoothstep(0.6, 0.8, wet) * smoothstep(0.985, 0.998, flatness)
    * (1.0 - smoothstep(0.5 * PUDDLE_RANGE, PUDDLE_RANGE, length(offset))) * (1.0 - smoothstep(0.3, 1.0, footprint));
  if (may <= 0.0) { return 0.0; }
  let n = 0.75 * broad_noise(offset) + 0.25 * (0.5 + 0.5 * detail_noise(offset, 1).x);
  let level = mix(0.85, 0.63, saturate((wet - 0.6) * 2.5));
  return may * smoothstep(level, level + 0.04, n);
}

// Slope of the rings that raindrops leave on still water near the camera, on a
// lattice fixed to the ground.
fn rain_rings(offset: vec3f, up: vec3f, footprint: f32) -> vec3f {
  let rain = precip_params.falling;
  let fade = (1.0 - smoothstep(9.0, 15.0, length(offset))) * (1.0 - smoothstep(0.03, 0.1, footprint));
  if (rain < 0.1 || fade <= 0.0) { return vec3f(0.0); }
  var slope = vec3f(0.0);
  for (var layer = 0; layer < 2; layer++) {
    let q = (detail.fraction + offset) * 3.0 + 0.5 * f32(layer);
    let cell = detail.cell * 3 + vec3i(floor(q)) + layer * vec3i(17, 59, 101);
    let turn = precip_params.ripple * 1.6 + cell_hash(cell);
    let c = cell + i32(turn) * vec3i(31, 7, 13);
    if (cell_hash(c) > rain / 8.0) { continue; }
    var d = fract(q) - 0.35 - 0.3 * vec3f(cell_hash(c + 1), cell_hash(c + 2), cell_hash(c + 3));
    d -= up * dot(d, up);
    let r = length(d);
    let age = fract(turn);
    let ring = r - 0.45 * age;
    slope += d / max(r, 1e-3) * (sin(ring * 45.0) * (1.0 - smoothstep(0.0, 0.1, abs(ring))) * (1.0 - age));
  }
  return 0.3 * fade * slope;
}

// Water depth over which the edge of the water fades in, in metres.
const SHORE_DEPTH = 0.2;

// Albedo of frozen water too far off to draw its own ice.
const FAR_ICE = vec3f(0.33, 0.39, 0.44);

// A tile texture where the own tile has turned `morph` of the way into its
// parent. Only the tiles that show are read.
fn tile_sample(map: texture_2d_array<f32>, own: vec2f, coarse: vec2f, ids: vec2u, morph: f32) -> vec4f {
  if (morph <= 0.001) { return textureSampleLevel(map, linearClamp, own, ids.x, 0.0); }
  let parent = textureSampleLevel(map, linearClamp, coarse, ids.y, 0.0);
  if (morph >= 0.999) { return parent; }
  return mix(textureSampleLevel(map, linearClamp, own, ids.x, 0.0), parent, morph);
}

// The terrain itself, dry or under water.
// `gridDx` and `gridDy` are the screen derivatives of the grid position, `dx`
// and `dy` those of the offset from the camera.
fn ground_color(in: Varyings, footprint: f32, heightWidth: f32, gridDx: vec2f, gridDy: vec2f, dx: vec3f, dy: vec3f,
  sunPixels: vec2f) -> vec3f {
  let uv = (in.grid * SPLIT + BORDER + 0.5) / TEXELS;
  let parentUv = ((vec2f(in.ids.zw) * f32(QUADS / 2u) + in.grid * 0.5) * SPLIT + BORDER + 0.5) / TEXELS;
  let morph = in.heightMorph.y;
  // Without mipmaps, a pixel on ground seen at a slant covers several texels
  // along one axis: it averages taps along it, or the fine detail shimmers.
  let long = SPLIT * select(gridDy, gridDx, dot(gridDx, gridDx) > dot(gridDy, gridDy));
  let texels = length(long);
  let taps = clamp(ceil(texels), 1.0, MAX_TAPS);
  let reach = long * min(1.0, MAX_TAPS / max(texels, 1e-6)) / TEXELS;
  var albedo = vec4f(0.0);
  var surfaceTexel = vec4f(0.0);
  var cover = vec4f(0.0);
  for (var i = 0.0; i < taps; i += 1.0) {
    let offset = reach * ((i + 0.5) / taps - 0.5);
    let own = uv + offset;
    let coarse = parentUv + 0.5 * offset;
    albedo += tile_sample(albedoTex, own, coarse, in.ids.xy, morph);
    surfaceTexel += tile_sample(normalTex, own, coarse, in.ids.xy, morph);
    cover += tile_sample(coverTex, own, coarse, in.ids.xy, morph);
  }
  albedo /= taps;
  surfaceTexel /= taps;
  cover /= taps;
  var normal = normalize(surfaceTexel.xyz);
  let slope = 1.0 - dot(normal, normalize(in.vertical));
  var ground = Ground(albedo.rgb, normal);
  // Ponds stay smooth.
  if (albedo.a > 0.2) {
    // z: sand above one half, gravel below it. w: cracked ground above, litter below.
    let loose = 2.0 * cover.z - 1.0;
    let crust = 2.0 * cover.w - 1.0;
    // Cobbled ground is both full gravel and full cracked, see the end of the
    // tile's shade pass; natural ground never sums above 1. Coarse tiles hold a
    // tint in w, too low to pass.
    let paved = smoothstep(1.05, 1.5, crust - loose);
    if (paved < 1.0) {
      ground = ground_detail(albedo.rgb, normal, slope, max(-loose, 0.0), max(loose, 0.0) * (1.0 - f32(SEA)), normalize(in.vertical), in.offset, dx, dy, footprint);
      if (length(in.offset) < 80.0) {
        ground = ground_material(ground, max(loose, 0.0), crust, slope, in.heightMorph.x, in.offset, footprint);
      }
    }
    if (paved > 0.0) {
      let laid = paving(albedo.rgb, normal, normalize(in.vertical), in.offset, dx, dy);
      ground = Ground(mix(ground.albedo, laid.albedo, paved), normalize(mix(ground.normal, laid.normal, paved)));
    }
  }
  // Sand stays dark and a little glossy just above the water. The band fades
  // where it is thinner than a pixel.
  let h = in.heightMorph.x;
  let wet = f32(SEA) * (1.0 - smoothstep(0.08, 0.35, h)) * min(1.0, 0.35 / max(heightWidth, 1e-6));
  let roughness = mix(albedo.a, 0.4, select(0.0, wet, h > 0.0));
  let open = sky_standOpenness(cover.x / forest_GEOMETRIC_SHARE * forest_MAX_DENSITY, 10.0);
  // The cover a little towards the sun, within the textures' border of two texels.
  var sunStep = SPLIT * (sunPixels.x * gridDx + sunPixels.y * gridDy);
  sunStep *= min(1.0, 2.0 / max(length(sunStep), 1e-6)) / TEXELS;
  let sunward = tile_sample(coverTex, uv + sunStep, parentUv + 0.5 * sunStep, in.ids.xy, morph).x;
  // Where the far forest covers the ground, it is not lit: only `bare` shows.
  let toAverage = forest_toAverage(cover.x, sunward, in.offset, detail.treeRange);
  let seen = toAverage < 1.0;
  if (in.stone.x > 0.0) {
    let rise = stone_field(in.foot, in.stone, length(in.offset), 1.0).xyz;
    ground.normal = normalize(ground.normal - (rise - ground.normal * dot(rise, ground.normal)));
  }
  var surfaced = Ground(ground.albedo * (1.0 - 0.35 * wet), ground.normal);
  var gloss = roughness;
  var film = 0.0;
  // The ground between the trees of the far forest, without its snow.
  var bare = ground.albedo;
  // None under water, the sea's or a river's or lake's. Where the ground stands
  // in for frozen water too far off to draw its own ice, snow lies on it; near
  // by, a bed stays bare under the water's surface.
  let under = saturate(-surfaceTexel.w);
  let ice = under * in.weather.z * step(0.0, h) * smoothstep(0.5, 2.0, footprint);
  let weather = in.weather.xy * step(0.0, h) * vec2f(1.0 - under, 1.0 - under + ice);
  surfaced.albedo = mix(surfaced.albedo, FAR_ICE, ice);
  bare = mix(bare, FAR_ICE, ice);
  gloss = mix(gloss, 0.25, ice);
  if (weather.x > 0.001 || weather.y > 0.05) {
    let up = normalize(in.vertical);
    let flatness = dot(normal, up);
    let porous = 1.0 - smoothstep(0.06, 0.2, slope);
    bare = sky_wetAlbedo(bare, weather.x, porous);
    if (seen) {
      let soaked = sky_soaked(ground.albedo, weather.x);
      surfaced.albedo = sky_wetAlbedo(surfaced.albedo, weather.x, porous);
      gloss = mix(gloss, gloss * mix(0.4, 0.65, porous), soaked);
      film = soaked * mix(0.8, 0.4, porous);
      var snow = 0.0;
      if (weather.y > 0.05) {
        let resolved = 1.0 - smoothstep(0.1, 0.5, footprint);
        var patchy = 0.5;
        if (resolved > 0.0) { patchy += 0.5 * detail_noise(in.offset, 1).x + 0.2 * detail_noise(in.offset, 4).x; }
        snow = sky_snowCover(weather.y, flatness, saturate(patchy), resolved);
        surfaced = Ground(mix(surfaced.albedo, sky_SNOW, snow), normalize(mix(surfaced.normal, normal, 0.7 * snow)));
        gloss = mix(gloss, 0.7, snow);
        film *= 1.0 - snow;
      }
      let pool = puddle(in.offset, soaked, flatness, footprint) * (1.0 - snow);
      if (pool > 0.0) {
        surfaced = Ground(surfaced.albedo * (1.0 - 0.3 * pool), normalize(mix(surfaced.normal, up, pool) + pool * rain_rings(in.offset, up, footprint)));
        gloss = mix(gloss, 0.04, pool);
        film = mix(film, 1.0, pool);
      }
    }
  }
  if (TRACKS != 0u && seen) {
    let sink = tracks_sink(in.offset);
    if (sink > 0.002) {
      let byte = tracks_material(in.offset);
      let kind = byte & 3u;
      let mud = f32(byte >> 2u) / 63.0;
      // Shallow ruts show as much as their ground can.
      let packed = smoothstep(0.0, 0.012, sink);
      if (kind == 0u) {
        // Pressed snow is darker and rougher.
        surfaced.albedo *= mix(vec3f(1.0), vec3f(0.72, 0.76, 0.84), smoothstep(0.0, 0.06, sink));
        gloss = mix(gloss, 0.85, packed);
      } else {
        // Tyres smooth what stood on sand, grass and soil.
        surfaced.normal = normalize(mix(surfaced.normal, normal, packed));
        if (kind == 1u) {
          surfaced.albedo *= 1.0 - 0.16 * packed;
          gloss = mix(gloss, 0.8, packed);
        } else {
          // Flattened grass, or packed soil; wet, it churns to dark glossy mud.
          let dry = select(vec3f(0.62), vec3f(0.64, 0.58, 0.44), kind == 2u);
          surfaced.albedo *= mix(vec3f(1.0), dry, packed);
          let churned = packed * smoothstep(0.1, 0.6, mud);
          surfaced.albedo = mix(surfaced.albedo, vec3f(0.07, 0.048, 0.03), 0.8 * churned);
          gloss = mix(gloss, 0.22, churned);
          film = max(film, 0.6 * churned);
          // Water stands in the bottom of the wettest.
          let pool = smoothstep(0.65, 0.95, mud) * smoothstep(0.1, 0.17, sink);
          surfaced.normal = normalize(mix(surfaced.normal, normalize(in.vertical), pool));
          gloss = mix(gloss, 0.04, pool);
          film = mix(film, 1.0, pool);
        }
      }
    }
    let resolved = 1.0 - smoothstep(0.1, 0.4, footprint);
    if (resolved > 0.0) { surfaced.normal = normalize(surfaced.normal + tracks_slope(in.offset) * resolved); }
  }
  let light = sky_lightShaded(in.offset, 0.0, seen);
  var color = vec3f(0.0);
  if (seen) { color = shade_lit(light, surfaced.albedo, gloss, surfaced.normal, in.offset, open, film); }
  // The blue is there where crowns are drawn: see the end of the tile's shade pass.
  let tint = 0.25 * vec3f(max(surfaceTexel.w, 0.0), cover.yw);
  return forest_shade(color, vec4f(tint, cover.x), sunward, bare, ground.normal, in.offset, detail.treeRange, weather, light, toAverage);
}

@fragment
fn fs(in: Varyings) -> @location(0) vec4f {
  let footprint = length(fwidth(in.offset));
  let h = in.heightMorph.x;
  let heightWidth = fwidth(h);
  let seaDx = dpdx(in.sea);
  let seaDy = dpdy(in.sea);
  let gridDx = dpdx(in.grid);
  let gridDy = dpdy(in.grid);
  let dx = dpdx(in.offset);
  let dy = dpdy(in.offset);
  // The mesh opens where the patch has ruts below it; elsewhere the two coincide,
  // and the mesh covers any cracks between the patch's quads.
  if ((TRACKS == 1u && tracks_away(in.offset) < tracks.radius && tracks_sink(in.offset) > 0.002) ||
    (TRACKS == 2u && tracks_away(in.offset) >= tracks.radius)) { discard; }
  // At least a texel, which doubles as the tile turns into its parent.
  let texel = sqrt((dot(dx, dx) + dot(dy, dy)) / max(dot(gridDx, gridDx) + dot(gridDy, gridDy), 1e-12)) / SPLIT;
  let sunPixels = forest_sunPixels(dx, dy, normalize(in.vertical), max(forest_RELIEF_REACH, texel * (1.0 + in.heightMorph.y)));
  // The shore is cut per pixel from the interpolated height.
  let water = select(0.0, saturate(-h / max(SHORE_DEPTH, heightWidth)), SEA && !LAND);
  if (ocean_WAKE && water > 0.0 && ocean_inHull(in.offset)) { discard; }
  if ((HIDE == 1u && water < 0.5) || (HIDE == 2u && water >= 0.5)) { discard; }
  var color = vec3f(0.0);
  if (water < 1.0 || -h < WATER_BED_DEPTH) { color = ground_color(in, footprint, heightWidth, gridDx, gridDy, dx, dy, sunPixels); }
  if (water > 0.0) {
    let up = normalize(in.vertical);
    color = mix(color, water_shade(in.sea, seaDx, seaDy, in.offset, up, max(-h, 0.0), color, rain_rings(in.offset, up, footprint)), water);
  }
  return vec4f(color, 1.0);
}

// The wireframe of the land and the water, in their own colours. Its HIDE is
// what is drawn solid, and so left out here.
override LAND_R: f32 = 0.0; override LAND_G: f32 = 0.0; override LAND_B: f32 = 0.0;
override WATER_R: f32 = 0.0; override WATER_G: f32 = 0.0; override WATER_B: f32 = 0.0;

@fragment
fn fs_wire(in: Varyings) -> @location(0) vec4f {
  let water = SEA && in.heightMorph.x < 0.0;
  if ((HIDE == 1u && !water) || (HIDE == 2u && water)) { discard; }
  return vec4f(select(vec3f(LAND_R, LAND_G, LAND_B), vec3f(WATER_R, WATER_G, WATER_B), water), 1.0);
}
