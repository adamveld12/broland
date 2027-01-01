# Planet: height, climate, biomes and landforms

This is Terra; for the Moon see [Airless worlds](airless-worlds.md), for [Mars](mars.md) and [its moons](phobos-and-deimos.md) their own pages. The planet is a sphere of radius 6,360 km whose ground height, climate and biome are functions of a direction. The code is in `src/planet/`, `src/cube.ts` and the constants in `src/contracts.ts`; nothing is stored per point except what you [paint](painting.md).

![The planet seen from orbit, with oceans, continents and biome colours.](../images/planet-orbit.webp)
*The whole planet comes from the same functions as the ground underfoot.*

## Where to look

| Question | Function | File |
| --- | --- | --- |
| Height of a point, on the CPU | `CpuHeightField.heightAt` | `src/planet/terrain.ts` |
| Height of a point, on the GPU | `terrain()` | `src/planet/terrain.wgsl` |
| Temperature and moisture | `climateAt` | `src/planet/biomes.ts`, `src/planet/biomes.wgsl` |
| Which biomes, in what shares | `biomeAt`, `biome_weights` | `src/planet/biomes.ts`, `src/planet/biomes.wgsl` |
| Landforms | `Landforms`, `landforms()` | `src/planet/landforms.ts`, `src/planet/landforms.wgsl` |
| Rivers, lakes, roads and islands cut into the ground | `shape_height` | `src/planet/features.wgsl`, `src/vector/shape.ts` |
| Colour of the ground | `surface()`, `biome_ground()` | `src/planet/terrain.wgsl` |
| Trees | [Forest](forest.md) | `src/forest/density.ts` |
| Single plants | [Plants](plants.md) | `src/plants/place.ts` |

## What it does

- A continent and ocean layout with about 60 % of the sphere below sea level before landforms.
- Mountain ranges, hills and rough ground down to 2 m features.
- A climate from latitude, height and noise.
- Ten land biomes that blend into one another.
- Landforms that belong to each biome.
- Branching gullies on mountain slopes.
- Painted changes to height, smoothness, temperature, moisture, biome and plant density. See [Painting](painting.md) and [Paint the land](../how-to/paint-the-land.md).

There is no menu or slider for the generator. The seed is `TERRA.seed` = 1 in `src/bodies/home.ts`.

### Ranges

| Property | Range |
| --- | --- |
| Height | −8,000 m to 9,000 m relative to sea level |
| Heights above 6,000 m | compressed: `6000 + 3000·tanh((h − 6000) / 3000)` |
| Moisture | 0 to 1 |
| Biome weights | 0 to 1 each, summing to 1 |

## How it works

### Cube faces

A direction is a unit vector in surface axes (+z is the spin axis). The sphere is split into six cube faces: 0 +x, 1 −x, 2 +y, 3 −y, 4 +z, 5 −z. On a face, `u` and `v` run from −1 to 1 and the direction is `axis + u·FACE_U + v·FACE_V`, normalised.

`src/cube.ts` converts both ways:

| Name | Does |
| --- | --- |
| `faceOf(x, y, z)` | The face a direction pierces |
| `cubeDirection(face, u, v, out)` | Unit direction of a face point |
| `project(face, dir)` | `u`, `v` of a direction on a face. The result object is reused by the next call |

Terrain tiles use `u`, `v` directly. Plant cells warp them first ([Plants](plants.md)).

### Noise

`src/planet/noise.ts` and `terrain.wgsl` hold the same integer hash and the same 3D gradient noise. An octave is a lattice with a wavelength in metres, a hash seed and a shift. The noise is evaluated at metre coordinates on the sea-level sphere. `sampleSlope` (`noise_slope`) also returns the derivative per metre.

There are 46 octaves (`src/planet/terrain.ts`):

| Group | Count | Wavelengths |
| --- | --- | --- |
| Domain warp | 2 layers of 3 | 524 km, 66 km |
| Continent | 7 | 4,194 km down to 66 km |
| Mountain and hill masks | 3 | 2,097 km, 524 km, 262 km |
| Mountain ridges | 7 | 131 km down to 2 km |
| Detail | 16 | 32 km down to 1 m |
| Climate | 7 | 1,049 km, 262 km, 66 km, 16 km, 4 km, 1 km, 256 m |

Climate octaves use a fixed seed, so climate does not depend on the planet seed.

### Height, in order

1. **Warp.** The point is moved by two layers of noise, up to about 60 km and 8 km. All later octaves except climate use the moved point.
2. **Continent.** Seven octaves summed with gain 0.6. `d` is the sum minus the sea value. The sea value is the 60th percentile of the sum over 4,096 points spread evenly over the sphere.
3. **Base height.** For `d > 0`: `150·clamp(10d) + 1800·d`. Otherwise: `−150·clamp(−20d) − 3800·smoothstep(0.02, 0.55, −d) + 1500·d`.
4. **Masks.** Mountains lie inland (`smoothstep(0, 0.3, d)`) along the zero line of one noise, gated by a second noise. A third noise sets hills.
5. **Ridges.** A ridged multifractal: `r = max(1 − |2n|, 0)`, `v = r²·weight`, next weight `clamp(1.7v)`. The first amplitude is 3,200 m and each octave halves it. The sum is multiplied by the mountain mask.
6. **Detail.** Each octave adds `noise × wavelength` (× 0.6 below 64 m, × 1.2 for the 4 m and 1 m octaves, so that their hummocks and stones show). The sum is scaled by `rough = 0.006 + 0.05·hills + 0.09·mountain`. Octaves of 16 m and shorter use at least 0.08. Octaves of 2 km and shorter are also scaled by the biomes' roughness factor (below). In alpine ground, octaves of 128 m and shorter are creased to look like broken rock.
7. **Lift inland hollows.** Ground under 25 m away from the coast is pulled up towards 25 m, except in districts chosen by the hill noise. This keeps continents from being covered in puddles.
8. **Paint.** `h = h·(1 − calm) + off`, where `off` is the painted height.
9. **Landforms** of the biomes, on ground above 3 m, fading in up to 40 m.
10. **Gullies** on mountains, painted mountains and alpine ground.
11. **Cap** above 6,000 m and clamp to the height range.
12. **Features.** Rivers, lakes, islands and roads shape the result. See [Rivers and lakes](rivers-and-lakes.md) and [Roads](roads.md).

`CpuHeightField.baseHeightAt` skips the biomes and features: no landforms and no biome smoothing. Warp, mountains, detail, paint and mountain gullies still apply.

### Climate

```
temperature = 29 − 46·sin²(lat) − 0.0065·max(height, 0) + noise            [°C]
moisture    = clamp(0.5 + noise
              + 0.2·(1 − smoothstep(20, 450, height))       lowlands are wetter
              − 0.25·smoothstep(500, 2800, height)          high ground is drier
              − 0.22·exp(−((lat − 0.45) / 0.18)²)           dry belt near 26°
              + 0.25·exp(−(lat / 0.2)²))                    wet equator
```

`lat` is in radians. This is the yearly mean, which the biomes follow; the weather adds the [season](weather.md#season) to the temperature. Painted biomes pull temperature and moisture towards their own values, then painted temperature and moisture offsets are added.

### Biomes

`biomeAt(dir, height, slope, out, paint)` returns ten weights. Slope is rise over run. A range such as `m 0.64–0.72` means the weight fades in over that range with `smoothstep`. The biomes are taken in the order of the rows, and each one takes its share of what the rows above left over.

| Order | Biome (`BIOMES` id) | What decides it | Painted climate (°C, moisture) |
| --- | --- | --- | --- |
| 1 | `alpine` | Height 1,100–1,700 m where temperature is below 7–13 °C; or height 2,000–2,700 m; or slope 0.6–1 above 800–1,400 m | −2, 0.5 |
| 2 | `wetland` | Moisture 0.55–0.65, height below 60–140 m, temperature above −6 to −2 °C, slope below 0.08–0.2, in patches set by noise | 12, 0.8 |
| 3 | `tundra` | Temperature below −7 to −3 °C | −9, 0.45 |
| 4 | `borealForest` | Temperature below 4–7 °C and moisture 0.28–0.36 or more. The drier rest of this cold share is `steppe` | 2, 0.5 |
| 5 | `desert` | Moisture below 0.24–0.32 | 25, 0.12 |
| 6 | `rainforest` | Temperature above 17–21 °C and moisture 0.64–0.72 or more | 27, 0.85 |
| 7 | `savanna` | Temperature above 17–21 °C, not rainforest | 25, 0.42 |
| 8 | `temperateForest` | Mild (the rest) and moisture 0.47–0.54 or more | 13, 0.62 |
| 9 | `shrubland` | Mild, not forest, temperature above 9–12 °C | 15, 0.42 |
| 10 | `steppe` | What is left: mild and drier and cooler, or cold and dry | 9, 0.38 |

**The start area.** Within 25 km of the direction `HOME` = (−0.7961, −0.1982, −0.5718), all unpainted land is temperate forest: there is no alpine ground or wetland. The normal rules take over fully at 45 km (straight-line distance). This keeps the coast, lake and river at the start point stable.

**Painted biomes** replace the natural ones by the painted share. High ground stays alpine. Painted mountains (200–900 m of added height) turn alpine even in the start area.

Deep under the sea (below −200 m before biomes) no biomes are computed.

### Biome roughness

Detail of 2 km and shorter is multiplied by a factor per biome. The factor applies on plains and fades out in mountains.

| rainforest | savanna | desert | shrubland | steppe | temperate | wetland | boreal | tundra | alpine |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0.7 | 0.25 | 0.25 | 0.9 | 0.3 | 1 | 0.05 | 0.35 | 0.12 | 1 |

Desert salt flats reduce the desert factor to about a twentieth.

### Landforms

Each landform is weighted by its biome's share. On the GPU each one fades out before it is smaller than the sample spacing. "Cells" means one jittered point per lattice cell, so features never overlap.

| Biome | Landform | Size | What decides where |
| --- | --- | --- | --- |
| desert | Sand seas (erg) | — | Noise at 32 km and 8 km; more likely in painted desert; not in mountains |
| desert | Transverse dunes | 10–24 m high, crests 256 m apart, slip face 34° | Sand sea where the 16 km "kind" noise is low |
| desert | Barchan (crescent) dunes | 100–190 m wide, in 85 % of 512 m cells | Middle values of the kind noise |
| desert | Star dunes | up to about 80 m high, three arms, 2 km cells | High values of the kind noise |
| desert | Salt flats (playa) | flat | 8 km noise, outside sand seas |
| desert | Mesas and buttes | up to 100 m, two cliffs over talus | Rock regions (16 km noise) outside sand and salt |
| desert | Dry washes | 4 m deep | Zero lines of a 2 km noise, on hard ground |
| savanna | Granite domes | up to about 215 m high, 0.5–1 km across | 22 % of 2 km cells; not in mountains |
| steppe | Long rolling hills | about 45 m plus 14 m | Between valley floors 8 km apart |
| shrubland | Rugged hills with gullies | about 55 m plus 24 m ridges, 7 m gullies | Between valley floors 2 km apart |
| rainforest | Steep, closely cut ridges | about 120 m plus 22 m and 6 m ridges | Between valley floors 4 km apart |
| temperateForest | Rounded hills | 30 m | 2 km noise; not in the start area unless painted |
| alpine | Crests, U-shaped troughs, side valleys | a side profile times 480 to 620 m | Zero lines of two 4 km noises inside 8 km troughs |
| alpine | Cirques (bowls under headwalls) | 500 m radius, at most 90 m deep | 60 % of 2 km cells |
| borealForest | Drumlins | about 1,000 × 250 m, 30 m high, long axis north to south | 70 % of 1 km cells |
| borealForest | Lake hollows | radius 35–250 m, drawn out north to south, 5 m deep | 80 % of 1 km cells, flat ground |
| borealForest | Smoothed bedrock | colour only | 512 m noise, GPU only |
| tundra | Ice-wedge polygons | about 16 m across, 0.45 m troughs | everywhere in tundra |
| tundra | Low mounds | 1.4 m | 32 m noise |
| tundra | Thaw ponds | radius 7–40 m, 1.3 m deep | 45 % of 256 m cells, flat ground |
| wetland | Flats about 1.1 m above sea level with channels and pools 2 m deep | — | Wetland share; painted wetland flattens only ground below 60–140 m |

Valley floors are the zero lines of two noises, so they connect. Hills are only added above the base and never cut into it, which lets water routed over this ground drain. Steppe, shrubland, rainforest and temperate hills start at 20 m above sea level and are full at 200 m.

![Sharp mountain crests and troughs with snow.](../images/planet-mountains.webp)
*Alpine ground: crests, troughs, cirques and gullies.*

![Sand dunes and rock in a desert.](../images/planet-desert.webp)
*Desert landforms.*

![A deep mountain valley with a river on its floor.](../images/planet-canyon.webp)
*A valley cut between mountains, with a river on its floor.*

![Flat dark ground with a net of frost cracks and patches of snow.](../images/planet-tundra.webp)
*Tundra: polygons of frost cracks, with snow left between them.*

### Gullies

`carve` (`land_carve`) runs down the ground's slope on mountains and alpine ground. Six octaves from 2 km to 64 m draw stripes across the slope, with sharp crests and rounded floors. Each octave adds its own slope, which the next one follows, so the gullies branch. Depth is 0.1 m per metre of spacing. Ground with a slope below 0.08 is left alone; the effect is full at 0.5.

### Colour

The tile producer computes colour and roughness for each texel (`shade` in `terrain.wgsl`), in this order:

1. Climate from the noise kept at the vertex, and biome weights from the texel's height and **slope**.
2. The biomes' own ground colours (`biome_ground`), mixed by weight, with patches from the finest noise. Temperate forest and the start area use `temperate_ground`: a mix of desert, dry grass, grass and tundra colours by moisture, height and temperature.
3. Beach sand below 2–6 m where it is warm enough and not wetland.
4. Rock on steep ground and on mountain crests. Desert strata and dune slip faces keep their own colour.
5. In alpine ground: green valley floors, dark layered cliffs, and pale scree at the foot of steeper rock.
6. Snow where it is cold. The effective temperature is lowered on crests and on faces turned towards the nearer pole, raised in tundra and in gullies' chutes, and steep faces shed snow.
7. Dark water in thaw ponds; seabed colour below sea level.
8. Features (`features_surface`): banks, beds under water, road colour.

The colour you see also gets near-camera detail, wetness, fresh snow and the far forest at draw time. See [Terrain](terrain.md).

### Vector features in the height

`features.wgsl` (and `shapeHeight` in `src/vector/shape.ts`) blend the terrain height towards a feature's own height with a blend factor `b`: `z = b·ze + (1 − b)·z` (Bruneton and Neyret 2008, section 5.2). Rivers cut a rounded bed, lakes a shelf, islands raise the ground, and roads level it on top of everything else. The same pass gives the share of each texel that is bed, bank, road or water, and how much forest is cleared. On the GPU the changed heights are then smoothed with a 3×3 Gaussian.

### Tile production

`PlanetProducer` (`producer.ts`) fills one quadtree tile with compute passes. The 64-bit centre of the tile is turned into a lattice cell and fraction per octave; the shader works with offsets in metres from the centre ([why](../explanation/planet-scale.md)).

| Pass | Grid | Writes |
| --- | --- | --- |
| `heights` | 73 × 73 vertices | Height at the tile's spacing and its parent's |
| `smoothing` | 73 × 73 | Filter, only when features are near |
| `mesh` | 69 × 69 | `height` texture: own height, parent mesh height |
| `spreading` | 263 × 70 | Slow terms interpolated along one axis |
| `detail` | 263 × 263 | Four samples per mesh quad |
| `shade` | 261 × 261 | `albedo`, `normal`, `cover` textures |

An octave contributes nothing below twice the sample spacing and fully from 2.6 times it. A term whose wavelength is at least 8 vertex spacings is computed at the vertices and interpolated for the detail grid.

Painted values are sampled on the CPU for every vertex (`paint-grid.ts`), 11 words per level of detail, and read by `paint.wgsl`. Height and calm are interpolated with Catmull-Rom between vertices.

The same shader code (`terrainCode()`) also builds the height maps for [mountain shadows](shadows-and-relief.md).

## Interfaces

Exports of `src/planet/index.ts`: `PlanetProducer`, `CpuHeightField`, `BIOMES`, `biomeAt`, `climateAt`, `Biome`.

| Name | Input | Result |
| --- | --- | --- |
| `new CpuHeightField(body, features?, paint?)` | | CPU ground |
| `.heightAt(dir)` | unit direction | height above sea level, m |
| `.baseHeightAt(dir)` | unit direction | height without biomes or features, m |
| `.waterAt(dir)` | unit direction | river or lake surface, m, or −Infinity |
| `.pond`, `.sand`, `.wash` | after `heightAt` | 0 to 1 at that point |
| `climateAt(radius, dir, height, paint?)` | height in m | `{ temperature (°C), moisture (0–1) }` |
| `biomeAt(dir, height, slope?, out?, paint?)` | slope as rise over run | `Float32Array` in `BIOMES` order; meaningful on land |
| `PlanetProducer.produce(encoder, tile, slot, textures)` | `TileId` | records the passes for one tile |

Simulators get ground height and surface kind through the [simulator API](simulator-api.md). See [Sample the ground](../how-to/sample-the-ground.md).

## Constants that matter

| Value | Unit | Meaning | File |
| --- | --- | --- | --- |
| 6,360,000 | m | `TERRA.radius` | `src/bodies/home.ts` |
| −8,000 / 9,000 | m | height limits | `src/bodies/home.ts` |
| 1 | — | `TERRA.seed` | `src/bodies/home.ts` |
| 60,000 / 8,000 | m | warp amplitudes | `src/planet/terrain.ts` |
| 3,200 | m | first ridge amplitude | `src/planet/terrain.ts` |
| 0.1 | m per m | gully depth per spacing | `src/planet/landforms.ts` |
| 25,000 / 45,000 | m | start area: unchanged inside, normal outside | `src/planet/biomes.ts` |
| 0.0065 | °C per m | temperature drop with height | `src/planet/biomes.ts` |
| 8 | vertex spacings | wavelength from which a term is interpolated | `src/planet/terrain.wgsl` |

## Cost

Most of a tile's GPU time goes to the detail samples; it has not been measured at the tiles' present size. A CPU height lookup takes about 1.4 µs.

## Limits

- One planet shape per seed; no user control of the generator.
- No plate tectonics or erosion simulation. Mountains, gullies and valleys are noise-based.
- Overhangs and caves are not possible: height is a function of direction.
- Rivers and lakes are not computed here; see [Rivers and lakes](rivers-and-lakes.md).
- The CPU evaluates full detail only; a distant mesh is smoother than the CPU ground.
