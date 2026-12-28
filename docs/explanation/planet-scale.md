# Working at planet scale

Terra has a radius of 6,360 km, and you can stand on it and see individual leaves, or see all of it from orbit. This page explains the three problems that follow: number precision, the amount of detail, and keeping the CPU and GPU in agreement.

![The planet seen from orbit.](../images/planet-orbit.webp)
*The same ground is used from here down to centimetres.*

## Precision

GPU shaders work in 32-bit floats. At 6,360 km from the planet's centre, neighbouring `f32` values are 0.5 m apart. A vertex stored as a planet-centred position would jitter and snap. CPU code uses 64-bit numbers, which are exact enough everywhere. The rule in `src/contracts.ts` is: nothing larger than a camera-relative offset is sent to the GPU as a position.

| What | How it stays precise | File |
| --- | --- | --- |
| Rendering | All drawing is in surface axes with the camera at the origin; `viewProj` is camera-relative | `src/frame.wgsl` |
| Stored places (tile corners, plant cells, the camera) | Split into whole metres as `i32` and the rest as `f32`. The shader subtracts whole metres first, which is exact. A stored place does not change when the camera moves | `src/upload.ts` |
| Ground mesh | Vertices are built from the four corners relative to the camera. The small difference between the flat quad and the sphere is computed from corner differences, because computing `1 − |m|` directly would be wrong by 0.4 m | `src/terrain/terrain.wgsl` |
| Noise | For every octave, the CPU computes the tile centre's lattice cell (integer) and fraction in 64-bit. The shader adds only the offset from the centre | `src/planet/producer.ts` |
| Vertex directions | The direction of a vertex minus the centre direction is computed by a formula without cancellation | `directionDelta` in `src/planet/terrain.wgsl` |
| Close-up detail | Value noise, the grain texture and ripples are addressed from the camera's whole metres, so patterns stay fixed to the ground | `src/terrain/terrain.wgsl` |
| Plants | Each instance is an `f32` offset from its cell's origin | `src/plants/place.ts` |
| Depth | Reversed `depth32float` with no far plane | `src/contracts.ts`, `src/frame.ts` |

The gain is that the shaders never need 64-bit emulation. The cost is that every system that stores positions for the GPU has to follow the same split, and data that depends on the camera has to be refreshed or be expressed relative to stored origins.

## The cube sphere

The ground is addressed on the six faces of a cube projected onto the sphere. Each face is a square that splits into four, again and again, so a tile is just `(face, level, x, y)`. A latitude–longitude grid would crowd its cells at the poles; the cube has no such points.

The price is that tiles are not all the same size. With plain cube coordinates a tile near a corner is smaller than one at a face centre, down to 1/√3 in length. The terrain selection accounts for this when it decides where to split (`src/terrain/quadtree.ts`). Plant placement instead warps the coordinates with `u = tan(s·π/4)`, which keeps cells nearly equal, because density per square metre matters there (`src/plants/place.ts`). Seams between faces need care: placement looks up the neighbouring face when a cell search runs past an edge, and tiles hide cracks with skirts.

## Worlds that are not round

Phobos is 26 km long and 18 km thick, and uses the same ball: its ground is a height above a sphere of 11 km, down to −2.7 km and up to 2.1 km. That keeps tiles, collision and painting as they are, at the price of no overhangs. Where a sphere's shape was taken for granted, the smooth ellipsoid replaces it: up, the slope of the ground, the light and the long shadows. Its height is worked out from the tile's centre on, as a radius in `f32` would round to a millimetre, which shows as facets close by. Details: [Phobos and Deimos](../reference/phobos-and-deimos.md).

## Levels of detail

Detail that is smaller than a pixel costs time and flickers. So each system draws less with distance, and tries to keep the average the same so that the change is not seen.

### Ground

A quadtree tile splits when the camera is within 1.6 to 2 tile sizes. As a vertex gets farther away it **morphs**: its height moves to where the coarser parent mesh would put it, and it gets there exactly when the parent takes over. Neighbouring levels therefore meet. A skirt covers what is left. A tile that arrives late fades in from its parent's shape.

Noise follows the same idea. In tiles, an octave is left out below twice the sample spacing and is complete from 2.6 times it. Landforms fade the same way. The close-up noise added when drawing is computed per pixel nearby and read from a mipmapped texture farther out, so it averages out instead of flickering. Each vertex stores its own height and its parent's, both computed with the filtering of their level. Details: [Terrain](../reference/terrain.md).

### Forest

| Range | What is drawn |
| --- | --- |
| near | single trees |
| beyond the tree range | crowns and shaded ground painted on the terrain |
| texels under 15–48 m | one disc per tree, where that tree stands |
| coarser | the average cover and colour |

The discs use the same placement hash as the trees. The average uses the same density tables, and stands and groves that a tile cannot resolve are replaced by their means. The far light is measured on stands of the engine's own trees, and near trees use the same light functions. Details: [Forest](../reference/forest.md).

### Single plants

Plants do not morph geometry. A near plant is a full mesh, then a lighter mesh, then views baked from 64 directions. Neighbouring levels cross-fade by dithering pixels. Grass and shrubs thin out with distance and the survivors grow a little wider, which covers more of the ground. Trees leave one by one over the last quarter of the tree range while the forest shading takes over. Details: [Plants](../reference/plants.md).

## One ground, computed twice

The GPU needs the height of millions of samples to make tiles. The CPU needs heights for collision, for placing plants, for roads and water and for simulators, at any point and at once. Reading GPU results back takes frames, so the CPU computes the ground itself.

| GPU | CPU mirror |
| --- | --- |
| `src/planet/terrain.wgsl` | `src/planet/terrain.ts`, `src/planet/noise.ts` |
| `src/planet/biomes.wgsl` | `src/planet/biomes.ts` |
| `src/planet/landforms.wgsl` | `src/planet/landforms.ts` |
| `src/planet/features.wgsl` | `src/vector/shape.ts` |
| `src/forest/density.wgsl` | `src/forest/density.ts` |

How they are kept the same:

- The noise hash is integer arithmetic and identical bit for bit. The noise formulas are the same.
- Both use the same octaves, constants and order of steps. Tables such as species shares and biome climates are generated into the shader from the TypeScript.
- Painted values are sampled on the CPU for every vertex and handed to the shader, so both read the same numbers (`src/planet/paint-grid.ts`).

Where they differ:

- The GPU computes in `f32`. Masks are given wide ramps, because a steep ramp would magnify rounding into centimetres of height.
- The GPU filters detail by sample spacing. The CPU always evaluates full detail, which is what the finest tiles show.
- The mesh is flat between vertices; the CPU surface is smooth.
- The GPU smooths heights near rivers, lakes and roads with a 3×3 filter; the CPU does not.
- The GPU forest cover on the ground does not know some things that CPU placement knows, such as each tree's own biome weights.

The tradeoff of mirroring is that every change to the ground must be made in two places. In return, the CPU can answer for any point without the GPU, including in the plant worker, which has no GPU at all.

To see where a single point's values come from, start with the table in [Planet](../reference/planet.md#where-to-look).
