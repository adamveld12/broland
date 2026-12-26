# Forest

The forest rules decide how densely trees, shrubs and ground plants grow, and which species; the far forest is drawn on the terrain from those same rules. The code is in `src/forest/` and `scripts/forest-tables.ts`.

![A forested landscape seen from far away.](../images/forest-far.webp)
*Far away, the forest is shaded on the ground.*

## What it does

- One rule for density and species, used by the [plants](plants.md) around the camera and by the tiles far away.
- Stands and clearings, and patches of one species.
- A tree line, and no trees on water, beaches, steep rock, frozen ground or open tundra.
- At middle distance, one disc per tree on the ground, placed where the tree itself stands.
- Farther out, an average crown cover and colour with the same mean.
- Lighting that accounts for crowns shading each other and the ground, hotspot and backlight.
- Wet and snowy forest.

![Single trees near the camera, merging into ground shading.](../images/forest-near.webp)
*Near trees are drawn one by one; past their range the ground takes over.*

Forest has no controls. Painting can raise or lower tree density ([Painting](painting.md)).

## How it works

### Growth per biome (`density.ts`)

`tree`, `shrub`, `grass` are shares of the densest stand (1 is closed; rainforest's 2 crowds wide crowns together). `clump` is how strongly the form breaks into stands and clearings. `grove` is the share of plants that take their patch's species. `under` is the density of shrubs and ground plants under a closed canopy, as a share of that in the open.

| Biome | tree | shrub | grass | clump | grove | under |
| --- | --- | --- | --- | --- | --- | --- |
| rainforest | 2 | 0.8 | 0.8 | 0.1 | 0.35 | 0.8 |
| savanna | 0.25 | 0.25 | 0.95 | 0.6 | 0.75 | 0.6 |
| desert | 0.08 | 0.25 | 0.07 | 0.5 | 0.6 | 1 |
| shrubland | 0.2 | 0.8 | 0.45 | 0.5 | 0.7 | 0.5 |
| steppe | 0.025 | 0.2 | 1 | 0.8 | 0.7 | 0.6 |
| temperateForest | 0.95 | 0.5 | 0.8 | 0.85 | 0.75 | 0.5 |
| wetland | 0.25 | 0.5 | 0.9 | 0.6 | 0.8 | 0.7 |
| borealForest | 0.9 | 0.5 | 0.85 | 0.6 | 0.85 | 0.7 |
| tundra | 0 | 1 | 0.85 | 0.3 | 0.75 | 1 |
| alpine | 0.8 | 0.8 | 0.8 | 0.8 | 0.8 | 0.8 |

The densest stand is 0.02 trees per m² (`MAX_TREE_DENSITY`).

### Species mix

Each species lists the biomes it grows in and its share ([Plants](plants.md#species-by-biome)). Per biome and form the shares are normalised. Species in bright flower (`BLOOMS`) count 0.3 of their share and never form patches. A tree species whose mean height is under 3 m is placed and drawn as a shrub.

### Patterns

| Function | Pattern | Cell size: tree, shrub, grass |
| --- | --- | --- |
| `standAt` | value noise, `smoothstep(0.25, 0.45)`; 0 is a clearing | 140 m, 45 m, 18 m |
| `groveAt` | one number per irregular patch (nearest jittered lattice point) | 90 m, 35 m, 12 m |

`clearings(clump, stand) = 1 − clump + clump·(0.12 + 0.88·stand)` scales density.

### Where trees cannot be

`treeLimits` multiplies four factors:

| Limit | Fades over |
| --- | --- |
| Height above the sea | 2.5 to 5 m (in full wetland 0.2 to 0.7 m) |
| Slope (rise over run) | 0.55 to 0.95 |
| Temperature | −7 to −2 °C |
| Tundra share | 0.1 to 0.6 |

Alpine tree cover also fades from 5 °C down to −2 °C: the tree line.

### Cover

`treeCover` returns the share of ground under crowns. Each biome contributes its mean crown cover, moved towards the local patch species by `grove`, then scaled by `clearings`. A crown's area is the smaller of its spacing squared and 60 % of the circle of its reach. In alpine ground the density is multiplied by 0.35 for shelter. A painted share of tree density blends in a stand of cover 0.8.

`density.wgsl` is the GPU mirror (`forest_cover`). Where a tile cannot resolve stands or groves it uses their means (0.813 for stands), so brightness does not change as tiles split.

### Discs (`discs.ts`, `discs.wgsl`)

Where tile texels are under 48 m, the shader re-runs the placement of the tree layer and draws each tree as a disc in the `cover` texture. Discs are full up to 15 m texels and give way to the average between 15 and 48 m. A crown smaller than a texel is spread over a disc of the texel's area. Radii are capped at 7 m. Each disc's colour is its species' tint, varied by ±25 %. This is section 4 of Bruneton and Neyret 2012.

### Light (`light.wgsl`, `forest.wgsl`)

This follows section 6 of Bruneton and Neyret 2012. A patch of forest is split into sunlit ground, shaded ground and crowns. The shares come from a 16 × 16 × 65 table (view angle, sun angle, azimuth, density), measured on stands of Norway spruce (conifer) and Beech (broadleaf). Dark crowns are treated as conifers.

`forest_shade` turns the terrain colour into forest with distance, relative to the range `R` of single trees:

| Distance | Change |
| --- | --- |
| 0 to 0.8 R | ground between trees turns into its forest average |
| 0.73 R to R | crowns appear on it |

Seen at a slant, crowns close up (`1 − (1 − cover)^(1 / max(v·n, 0.3))`). Sunward and far sides of stands differ, from a second read of the cover map towards the sun. The same light functions are used by the near trees, so that the two meet.

### Table generation (`scripts/forest-tables.ts`)

```sh
bun scripts/forest-tables.ts
```

It builds the two species' meshes, voxelises stands at 0.35 m, casts 1,600 view rays per angle and sun rays from their hits, and writes `src/forest/tables.ts` (table, crown aspect, crown albedo). Run it again after changing those species or `tree_shade`. Do not edit `tables.ts`.

## Interfaces

| Export | File | Meaning |
| --- | --- | --- |
| `treeCover(dir, weights, height, slope, temperature, painted?, share?)` | `density.ts` | cover 0 to 1. `weights` from `biomeAt`; `painted` is the painted share of tree density, `share` that share times the density |
| `treeLimits(weights, height, slope, temperature)` | `density.ts` | 0 to 1 |
| `GROWTH`, `MIXES`, `pickSpecies(biome, form, u)` | `density.ts` | growth table and species choice |
| `standAt`, `groveAt`, `clearings`, `lowland` | `density.ts` | patterns and limits |
| `spacingOf(id)` | `density.ts` | m between neighbours: the larger of spacing and 0.8 × reach |
| `formOf(species)` | `density.ts` | `"tree"`, `"shrub"` or `"grass"` as placed |
| `MAX_TREE_DENSITY` | `index.ts` | per m² |
| `FOREST_LIGHT_WGSL`, `FOREST_WGSL`, `createForestTables(device)` | `index.ts` | shader code and the light table |
| `DISCS_WGSL`, `writeDiscTile(seed, tile, data, offset)` | `discs.ts` | used by the tile producer |

## Constants that matter

| Value | Unit | Meaning | File |
| --- | --- | --- | --- |
| 0.02 | trees/m² | densest stand | `density.ts` |
| 0.8 | share | ground under crowns in the densest stand (`GEOMETRIC_SHARE`) | `density.ts` |
| 3 | m | trees lower than this are shrubs | `density.ts` |
| 15 – 48 | m per texel | discs give way to the average | `discs.wgsl` |
| 1.3 | per m | foliage extinction used in the measurement | `scripts/forest-tables.ts` |

## Cost

Discs add to the time of producing a tile; no separate figure is in the source.

## Limits

- Discs do not know each tree's own biome weights or alpine shelter, desert washes, ponds, or the gap kept to water and roads. Those are known only to CPU placement; the tile instead removes cover near water and roads.
- The far forest has no height: it does not change the silhouette of the land.
- The light table is measured on two species only.
