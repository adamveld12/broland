# Terrain

The terrain is a quadtree of square tiles on the six cube faces that is selected, filled and drawn each frame. The code is in `src/terrain/`; what goes into a tile is described in [Planet](planet.md).

![Lakes, valleys and snowy mountains from 2 km up.](../images/terrain-tiles.webp)
*One view uses about 300 tiles of many levels, smaller towards the camera; their borders do not show.*

## What it does

- Draws the ground from orbit down to sub-metre vertex spacing.
- Picks tile levels by distance, and drops tiles behind the horizon or outside the view.
- Changes detail without popping: vertices morph into the parent mesh as distance grows, and a tile that arrives late grows out of its parent.
- Regenerates tiles in place when rivers, roads or paint change.
- Draws water where the ground is below sea level, with [ocean](ocean.md) waves.
- Adds close-up detail: pebbles, grass clumps, rock creases, sand ripples, strata, cracked mud, leaf litter.
- Shows wet ground, puddles with raindrop rings, fresh snow and far ice ([Rain and snow](rain-and-snow.md)).
- Shades the [far forest](forest.md) on the ground.

Terrain has no settings of its own.

## How it works

### Tiles

A tile is `TileId { face, level, x, y }`. Level 0 is a whole cube face; the children of `(x, y)` are `(2x+i, 2y+j)`. Levels go to 19.

| Level | Tile edge at a face centre | Vertex spacing |
| --- | --- | --- |
| 0 | 12,720 km | 199 km |
| 10 | 12.4 km | 194 m |
| 18 | 49 m | 0.76 m |
| 19 | 24 m | 0.38 m |

Each tile has 64 × 64 quads. Colour, normal and cover textures have 4 samples per quad, so their texel spacing at level 18 is about 0.19 m in the middle of a cube face and finer towards its edges.

### Selection (`index.ts`, `quadtree.ts`)

Each frame, starting from the six root tiles:

1. Drop tiles hidden behind the horizon (an occluder sphere at the lowest possible ground) or outside the view frustum, using the tile's known height range.
2. Split a tile if the camera is closer than `split` × tile size. `split` is between 1.6 and 2. Tile size shrinks towards cube corners to match the projection.
3. Draw the children that exist. Where a child is still missing, draw a **stand-in**: the child's area on the parent's mesh.

Tiles are drawn near to far, as they are visited: the camera's face first, and of four children the one on the camera's side first. Ground behind drawn ground then fails the depth test before it is shaded.

`split` goes down by 0.4 % per frame when more than 488 of 512 slots (976 of 1024) are wanted and up by 0.1 % per frame below 400 (800), so that the finest tiles always fit the cache. At its lowest, the reaches of levels 19 and 18 shrink instead.

### Production and cache

| Item | Value |
| --- | --- |
| Cache slots | 1024 on a living world where the adapter allows 1024 texture array layers, else 512; least recently used replaced, root tiles stay |
| Tiles produced per frame | 6 (the first frame makes all 6 roots) |
| Of those, outdated tiles while others are missing | 3 |
| Order for missing tiles | coarsest level first, then nearest |
| Order for outdated tiles | longest outdated first, then finest |
| Fade-in of a late tile | 15 frames |

`Terrain.invalidate(regions)` marks resident tiles that a changed region touches. A change thinner than an eighth of the tile's vertex spacing is ignored. Outdated tiles keep their old content until redone.

After a tile is produced, a small compute pass (`bounds.wgsl`) finds its lowest and highest point. The result is read back a few frames later (`bounds.ts`) for culling. Until then the range is taken from the parent, widened by an eighth of the tile size, at most 2,000 m.

### Geometry (`terrain.wgsl`)

- All tiles share one index buffer: a 67 × 67 vertex grid. The outer ring repeats the edge vertices, lowered by 5 % of the tile size (at most 5 km), as a **skirt** that hides cracks.
- The tiles are instances, drawn in runs that take turns between two pipelines: one for tiles whose lowest point, as read back, is over 1 m above sea level, which has the sea's shading compiled out, and one for the others. Without a sea, one draw call draws every tile.
- Vertex positions come from the four tile corners, relative to the camera, using Proland's spherical deformation.
- **Morphing.** A vertex blends from its own height to the height of the parent mesh. The blend starts at `(split + √2 + 0.03)` tile sizes, or at 0.7 of the parent's split distance if that is farther (levels 19 and 18 with their reaches), and ends where the parent stops splitting. Root tiles do not morph. Waves are blended the same way.

### Surface

The tile textures hold the result of [tile production](planet.md#tile-production):

| Texture | Format | Content |
| --- | --- | --- |
| `height` | `rg32float`, 69² | own height, parent mesh height (m) |
| `albedo` | `rgba8unorm`, 261² | linear colour, roughness |
| `normal` | `rgba8snorm`, 261² | normal in surface axes; `a` is crown red × 4, or below zero the share under inland water |
| `cover` | `rgba8unorm`, 261² | share under tree crowns, crown green × 4, sand above ½ and gravel below, cracked ground above ½ and litter and moss below (far tiles: crown blue × 4) |

The fragment shader:

1. Samples own and parent textures and blends them by the morph factor. There are no mipmaps; it takes up to 4 samples along a pixel's long axis.
2. Adds close-up detail: value noise at about 1 m, 25 cm and 5 cm, and ripples, strata, cracks and litter (within 80 m). Close by (fading from 30 to 60 m) the noise is computed per pixel. Beyond that, the 1 m and 25 cm octaves are read from the grain texture, until one noise cell is smaller than a pixel across the view.
3. Darkens and glosses sand within about 0.35 m above the water line.
4. Applies rain wetness, puddles (within 60 m), raindrop rings (within about 15 m) and fresh snow.
5. Lights the ground, then applies the far forest.
6. Where the height is below zero, blends in the water surface (`waves.wgsl`). The bed stays visible down to 80 m depth, through an extinction of 0.45, 0.09, 0.06 per metre (red, green, blue). The shore is cut per pixel over 0.2 m of depth.

The **grain texture** (`grain.ts`) holds the same kind of noise: 64 × 64 noise cells in 256 × 256 `rgba8snorm` texels with mipmaps, storing the value, its slope and its creases. It repeats and is sampled with anisotropic filtering (16×), so ground seen at a slant stays sharp. It is projected on the planes of the surface axes, mostly the one nearest to level. Its shading is 0.75 times as strong as the per-pixel noise.

![Ground close to the camera with pebbles and grass clumps.](../images/ground-close.webp)
*Detail below the texel size is added when drawing.*

## Interfaces

`Terrain` (`src/terrain/index.ts`):

| Member | Meaning |
| --- | --- |
| `new Terrain(device, producer, frameLayout, lightingWgsl, { lightingLayout, lightingBindGroup, ocean })` | |
| `update(view, encoder, aspect, treeRange)` | select tiles, record production. `treeRange` is how far single trees are drawn, m. Submit the encoder before the next update |
| `draw(pass)` | draw; the caller binds the frame uniform to group 0 |
| `invalidate(regions)` | regenerate tiles that changed regions touch |
| `textures` | the four array textures; layer = cache slot |
| `stats` | `tilesDrawn`, `tilesCached`, `tilesPending`, `gpuBytes` |
| `progress`, `settled` | first-load share, and whether everything wanted is drawn |

A producer implements `TileProducer` (`src/contracts.ts`): `produce(encoder, tile, slot, textures)`.

### Close relief (`blocks.ts`, `vs_block`)

On a living world with 1024 slots, tiles of levels 18 and 19 that come within 180 m are drawn in blocks of 16 × 16 mesh quads. A block's quads are cut by its distance, so that vertices are about 4.8 cm apart to 10 m, 9.6 cm to 30 m and 19 cm beyond. Blocks out of view are left out.

The added vertices are raised by the stones of `src/planet/stones.ts`: value noise with cells of 1 m, 50 cm and 25 cm, from smooth lumps to sharp ridges. How tall and how ridged depends on the biomes and mountains, is worked out with the tile and kept in the height texture. Each shape is taken about its mean, so the stones stand above and below the ground of the mesh, and fading them moves nothing. From lowest to highest they are up to 40 cm on alpine ground and mountains, about 12 cm on boreal, tundra and shrub ground, 7 to 9 cm elsewhere, 3 cm in wetland, none under water, on the shore, or where a river, lake or road shapes the ground. The pixel's normal takes the same noise's slope. The 25 cm shapes fade out from 8 to 11 m, the 50 cm ones from 25 to 35 m, and all of it fades out between 150 and 180 m. Where a coarser block adjoins, the finer one takes its straight line along the edge.

Plants and rocks stand on all three shapes. `CpuHeightField.heightAt`, which walking and vehicles use, has only the 1 m ones, and `smoothHeightAt` none: on mountain ground, where the stones are tallest, drawn ground and collision differ by 3 cm on average and 9 cm at most. Ruts press the finer shapes flat, so that wheels sit in what is drawn. A height field without features, which tools plan on, has no stones.

## Constants that matter

| Value | Unit | Meaning | File |
| --- | --- | --- | --- |
| 64 | quads | per tile side (`TILE_QUADS`) | `src/contracts.ts` |
| 4 | samples per quad | `TILE_SPLIT` | `src/contracts.ts` |
| 64, 256 | cells, texels per side | grain texture | `src/terrain/grain.ts` |
| 19 | level | `MAX_LEVEL` | `src/contracts.ts` |
| 512 / 1024 | tiles | cache `SLOTS` / `FINE_SLOTS` | `src/terrain/index.ts` |
| 100, 500 | m | `LEVEL_19_REACH`, `LEVEL_18_REACH`: how far those levels show near the ground | `src/terrain/index.ts` |
| 6 / 3 | tiles per frame | production / outdated | `src/terrain/index.ts` |
| 15 | frames | `FADE_FRAMES` | `src/terrain/index.ts` |
| 1.6 – 2 | tile sizes | `MIN_SPLIT`, `MAX_SPLIT` | `src/terrain/quadtree.ts` |

## Cost

- The GPU time of producing a tile has not been measured at its present size.
- Tile textures: about 438 MB for 512 slots, calculated from their sizes and formats. The grain texture adds about 0.35 MB.
- Measured GPU memory of the terrain tiles at 1920 × 1079: about 439 MB.

## Limits

- At most 6 tiles are made per frame, so fast movement shows coarse stand-ins for a moment.
- Level 19 is the finest mesh on a living world with 1024 slots, and 18 with 512. On a world without a sea it is the first level with tiles of 52 m or less (17 on Luna and Mars), on a moon that is not round 13 m or less (11 on Phobos, 10 on Deimos); smaller detail is shading only.
- With 512 slots the ground under you (`CpuHeightField`) still has the metre-wide relief that only level 19 can draw, so the two differ by up to about 10 cm more.
- The mesh is linear between vertices and can differ from the smooth CPU surface ([why](../explanation/planet-scale.md)).
