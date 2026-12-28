# Plants

162 species of trees, shrubs and ground plants are placed around the camera and drawn one by one. The species and their meshes are in `src/flora/`; placement and drawing are in `src/plants/`. Density rules are shared with the [forest](forest.md).

![Dense tropical forest close up.](../images/plants-rainforest.webp)
*Plants near the camera are textured meshes.*

## What it does

- Places grass, shrubs and trees deterministically from the seed: the same place always has the same plants.
- Chooses species by biome, in patches, with stands and clearings.
- Keeps plants out of water, off roads and away from steep rock, beaches and snow.
- Draws near plants as meshes and farther trees and shrubs from baked views.
- Casts tree shadows.
- Bends plants with the [wind](wind.md), with gusts that travel downwind.
- Lays fresh snow and rain wetness on them.

![Grass and flowers near the ground.](../images/plants-grass.webp)
*Ground plants reach about 150 m.*

![Shrubs in open country.](../images/plants-shrubs.webp)
*Shrubs reach 500 m.*

| Layer | Drawn to | Not generated above | Thinning | Cell size | Candidates per cell |
| --- | --- | --- | --- | --- | --- |
| grass | 150 m | 40 m/s | all to 25 m, then 25/distance, at least 18 % | 24 m | 22 × 22 |
| shrub | 500 m | 80 m/s | all to 100 m, then 100/distance, at least 20 % | 64 m | 20 × 20 |
| tree | up to 4,700 m | 600 m/s | by camera range only | 200 m | 28 × 28 |

New cells are built only while the camera's height above ground is below the layer's distance. Thinned survivors are widened up to 1.3 times to cover more of the ground, and keep their height. Between a town's houses no shrub or grass is taller than 1.2 m. At the start, and after you jump to a place, trees within 10 m and shrubs within 2 m of the camera are left out to keep the view clear (`Plants.exclude`).

Density per biome and painted density are described in [Forest](forest.md#growth-per-biome-densityts) and [Painting](painting.md).

## Asking for trees

`Plants.trees(at, radius)`, which scripts reach as `sim.trees` ([simulator API](simulator-api.md)), returns `{ point, trunk, height }` for every tree whose trunk comes within `radius` metres of `at`, measured along the ground. It reads the same instances that are drawn, so positions and sizes match the picture. It is cheap enough to call every frame for each vehicle.

- The list is empty where no cell has been built: before the plants arrive, far from the camera, and while the camera is too high or fast to generate trees.
- `trunk` is the radius of the stem, or of the whole clump of a tree with several stems. It leaves out the flare at the foot and roots. Creeping forms, such as dwarf willow and creeping juniper, have 0.
- Shrubs and grass are not returned.

## How it works

### Placement (`place.ts`, `worker.ts`)

A worker decides which cells exist, builds them nearest first and sends them to the main thread, so generation never delays a frame.

Each cube face is cut into `n × n` cells in `(s, t)`, with `u = tan(s·π/4)`. This keeps cells nearly equal in size. A cell's plants depend only on the seed, the layer and its integer address.

For a cell:

1. Sample heights on a grid (17 × 17 for grass, 5 × 5 otherwise) with `CpuHeightField`.
2. Classify biomes and temperature on a 5 × 5 grid, with slope. In alpine ground, note how far each node lies below points 120 m around it (shelter).
3. For each candidate (jittered inside its grid square):
   1. Pick one biome at random by weight, so neighbouring biomes mingle.
   2. Test against the biome's density (and painted density). Desert gets up to 3 times more for its washes.
   3. Pick a species: the patch's species (`groveAt`) with probability `grove`, else any by share. Flowering species never form patches.
   4. Apply clearings, and the room the species needs.
   5. Alpine: plants need shelter (hollows), slopes under 0.3–0.55, and trees a temperature above −2 to 5 °C (the tree line).
   6. Reject water and road. Reeds wade 1.5 m into water. Grass keeps 0.3 m from roads. Trees and shrubs keep their crown radius (3.5 m, 1 m) plus 0.5 m from roads, and thin out from crown + 2 m to crown + 17 m from water.
   7. Desert: palms keep to washes or within 80 m of water; loose dune sand is nearly bare.
   8. Trees: `treeLimits`. Shrubs and grass: thinned under canopy, none on beaches, slopes over 0.75 or temperatures under −10 °C.
   9. Ponds of the cold biomes: only shore plants wade in.
4. Order instances by a random rank, so that thinning draws a prefix.

Wetland ground plants crowd to within 10 m of open water. Tundra shrubs are scaled towards a mean height of 0.5 m. Alpine trees shrink towards the tree line.

An instance is 20 bytes: offset from the cell origin and scale (four `f32`), then yaw, tint and tree cover, rank and species.

Cells that a changed road, river or paint stroke touches are rebuilt and swapped in place.

### Species and meshes (`src/flora/`)

A `PlantSpecies` has a name, form, biomes with shares, height range, reach, spacing, mean tint and `build(seed, detail)`. `build` returns a mesh of tubes and textured cards with crown normals and a sway weight per vertex. Detail 1 is for the middle distance. All textures are painted in code into an atlas of 256 px tiles (`atlas.ts`, `paint.ts`, the `tiles.ts` files).

| Folder | Files | Growers |
| --- | --- | --- |
| `src/flora/trees/` | `index.ts`, `crown.ts`, `conifer.ts`, `exotic.ts` | crowned trees, conifers, palms, cacti, forked and creeping forms |
| `src/flora/shrubs/` | `index.ts`, `grow.ts` | broad leaves, bushes, canes, mats, rosettes, cacti |
| `src/flora/grasses/` | `index.ts`, `grow.ts` | grasses, ferns, reeds, flowers, mosses, horsetails |

`flora-worker.ts` builds every mesh once at start-up, off the main thread.

### Species by biome

"Tree" lists species placed as trees. Trees with a mean height under 3 m are placed as shrubs and are listed there with †.

| Biome | Trees | Shrubs | Ground plants |
| --- | --- | --- | --- |
| rainforest | Kapok, Brazil nut, Strangler fig, Cecropia, Açaí palm, Coconut palm, Tree fern | Heliconia, Giant taro, Lady palm, Hot lips, Spiked pepper | Bird's-nest fern, Sword fern, Spikemoss, Forest bamboo grass, Peace lily |
| savanna | Umbrella thorn, Baobab, Marula, Mopane, Sausage tree, Doum palm, Mesquite | Whistling thorn, Sicklebush, Red bushwillow, Leleshwa, Bitter aloe, Prickly pear | Red oat grass, Elephant grass, Guinea grass, Lehmann lovegrass, Wiregrass, Fireball lily |
| desert | Saguaro, Organ pipe cactus, Joshua tree, Quiver tree, Date palm, Mesquite, Desert ironwood, Palo verde, Doum palm, Saxaul | Creosote bush, Ocotillo, Prickly pear, Barrel cactus, Teddy-bear cholla, Century plant, Soaptree yucca, Brittlebush, Big sagebrush, Joint fir, Rubber rabbitbrush, Fourwing saltbush | Lehmann lovegrass, Indian ricegrass, Big galleta, Fluffgrass, Desert marigold, Mojave aster |
| shrubland | Olive, Cork oak, Holm oak, Stone pine, Aleppo pine, Italian cypress | Bitter aloe, Prickly pear, Century plant, Rosemary, Lavender, Mastic, Rockrose, Spanish broom | Esparto grass, Wild oat, False brome, Red poppy, Asphodel |
| steppe | Siberian elm, Russian olive, Black poplar, Saxaul, Wild apple, Pedunculate oak, White willow | Soaptree yucca, Big sagebrush, Joint fir, Rubber rabbitbrush, Fourwing saltbush, Siberian pea shrub, Hawthorn, Prickly rose | Indian ricegrass, Wild oat, Red poppy, Feather grass, Sheep fescue, Bluebunch wheatgrass, June grass, Steppe sage |
| temperateForest | Pedunculate oak, Beech, Silver birch, Sugar maple, Ash, Small-leaved lime, Scots pine, Holm oak, Wild apple, Black alder, Norway spruce, Quaking aspen, European larch | Hazel, Holly, Hawthorn, Elder, Rhododendron, Bramble, Red osier dogwood, Common juniper | Sword fern, Male fern, Bracken, Wood meadow grass, Bluebell, Wood anemone, Haircap moss |
| wetland | Bald cypress, White willow, Black alder, Red mangrove, Water tupelo, Black poplar, Black spruce | Heliconia, Giant taro, Elder, Red osier dogwood, Buttonbush, Grey willow, Sweet gale, Labrador tea | Elephant grass, Common reed, Cattail, Tussock sedge, Papyrus, Soft rush, Yellow flag iris, Sphagnum, Wood horsetail, Cotton grass |
| borealForest | Silver birch, Scots pine, Norway spruce, Black spruce, Balsam fir, Siberian larch, Jack pine, Quaking aspen | Dwarf birch†, Siberian dwarf pine†, Red osier dogwood, Grey willow, Sweet gale, Common juniper, Labrador tea, Prickly rose, Green alder, Bilberry, Bearberry | Male fern, Wood meadow grass, Haircap moss, Tussock sedge, Sphagnum, Wavy hair grass, Wood horsetail, Oak fern, Fireweed, Feather moss, Reindeer lichen |
| tundra | none | Arctic willow†, Dwarf birch†, Creeping juniper†, Krummholz spruce†, Siberian dwarf pine†, Grey willow, Labrador tea, Green alder, Bilberry, Crowberry, Bearberry, Lapland rosebay | Sheep fescue, Sphagnum, Fireweed, Feather moss, Reindeer lichen, Cotton grass, Bigelow sedge, Arctic poppy, Mountain avens, Moss campion |
| alpine | Scots pine, Norway spruce, Quaking aspen, Mountain pine, Swiss stone pine, Subalpine fir, European larch, Bristlecone pine | Creeping juniper†, Krummholz spruce†, Siberian dwarf pine†, Common juniper, Green alder, Bilberry, Crowberry, Bearberry, Alpenrose | Sheep fescue, Reindeer lichen, Arctic poppy, Mountain avens, Edelweiss, Blue moor grass, Curved sedge, Spring gentian, Alpine aster, Moss campion |

### Levels of detail

| Distance | Trees | Shrubs | Grass |
| --- | --- | --- | --- |
| near | full mesh, to `30·t` m | full mesh, to 22 m | full mesh, to 18 m |
| middle | lighter mesh, to `100·t` m | lighter mesh, to 110 m | lighter mesh, to 136 m |
| far | baked views, to the tree range | baked views, to 500 m | — |

`t = height / 14 m`, limited to 0.8–1.6. Levels cross-fade by dividing the samples of each pixel between them over ±10 % of the switching distance.

- **Meshes** (`near.ts`, `cull.wgsl`, `meshes.wgsl`). A compute pass counts and fills one instance list per species and level, then draws them indirectly.
- **Baked views** (`views.ts`, `bake.wgsl`). Each species is rendered from 8 × 8 directions on a hemi-octahedral grid that reaches 20° below the horizon. Trees get depth (256 px per view) and colour (128 px) views; shrubs get colour views (64 px). Trees have 20 slots, given to the species around the camera: about 13 make up nearly all trees in drawing range at a typical place, and more than 20 at one place in 15. A tree without a slot borrows the views of the most similar resident one, scaled to its height. One row of views is baked per frame.
- **Tree drawing** (`select.ts`, `select.wgsl`, `quads.ts`, `quads.wgsl`, `tree.wgsl`). A compute pass picks single trees into one list with four segments: trees large on screen, and small ones in three distance rings (from 2,300 m and 3,300 m). Trees under 0.5 px radius are dropped. The full shader reads the depth views along the view ray and the sun ray and blends the three nearest views (section 5 of Bruneton and Neyret 2012).
- **Tree range.** Between 800 m and 4,700 m. It shrinks when the cells in view hold more than 420,000 trees, and changes by 3 % of the difference per frame. Trees fade out one by one from 75 % of the range, and the [far forest](forest.md) covers the rest.

Grass, shrubs and trees do not morph their geometry; they fade by samples or appear and leave one at a time.

**Edges.** Plants are drawn in the [frame](frame.md#order-of-a-frame)'s 4-sample pass and write a sample mask from their opacity: a tree's views give its share of the pixel, with all but the thin rim of a crown counted as closed; leaf textures and shrub views an antialiased cut-out. Noise decides only between two steps of a quarter, so the mean is that share, and which samples are taken changes from pixel to pixel and layer to layer.

### Shadows (`caster.wgsl`, `meshes.wgsl`)

In the nearest shadow cascade, trees within 60 m cast from their meshes. All other tree shadows come from the view nearest the sun's direction, to 3 km. The farthest cascade draws 30 % of the trees, widened 1.6 times. See [Shadows and relief](shadows-and-relief.md).

### Wind (`sway.ts`, `common.wgsl`)

The mean wind 10 m above ground at the camera is eased over about a second. Plants lean downwind (less for tall ones and by each species' flex) with gust waves 67/53/41 m and 29/23/31 m apart along the axes, a swing whose period grows with height, and leaf flutter. Nothing moves below 0.5 m/s, or when the air density setting is 0. Motion of mesh plants fades between 40 and 90 m; farther sprites only lean.

## Interfaces

`Plants` (`src/plants/index.ts`), which also implements `ShadowCaster`:

| Member | Meaning |
| --- | --- |
| `update(view, aspect, encoder, step)` | stream, cull and record compute; `step` is real seconds |
| `draw(pass)`, `drawShadow(pass, cascade)` | |
| `treeRange` | m to which single trees are drawn; passed to the terrain |
| `exclude(dir, trees = 6, shrubs = 2)` | keep trees and shrubs out of a radius in m around a unit direction |
| `settled`, `progress`, `gpuBytes` | |

`src/flora/index.ts`: `SPECIES`, `speciesFor(biome, form)`, `paintAtlas()`, `TILE_SIZE`, `BIOMES`. `src/flora/upload.ts`: `createAtlas(device, atlas)`.

## Constants that matter

| Value | Unit | Meaning | File |
| --- | --- | --- | --- |
| 224 / 320 / 2688 | cells | resident cells for grass, shrub, tree | `place.ts` |
| 192 | species | table limit | `library.ts` |
| 20 | species | tree view slots | `shared.ts` |
| 420,000 | trees | range shrinks beyond | `quads.ts` |
| 60 | m | mesh shadows (`CAST_REACH`) | `near.ts` |
| 6 | cells per frame | uploads | `index.ts` |
| 6 | ms | longest worker slice | `worker.ts` |

## Cost

Not measured in the source. Sizes calculated from the code: instance buffers about 47 MB; tree depth views about 450 MB, tree colour views about 115 MB and shrub views about 70 MB as textures with mipmaps.

## Limits

- Plants are not solid: there is no collision with them in this code.
- No seasons and no growth.
- One mesh shape per species, varied by scale, turn and tint.
- Plants are built only around the camera, not around other points.
- Above 4,700 m over ground no new cells are built.
- Only the latest excluded circle is kept.
- A tree list segment that is full drops the trees beyond it.
