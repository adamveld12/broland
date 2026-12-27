# Painting

Brushes change the height, climate, biomes and plant density of the planet. The brush and paint data are in `src/paint/`, and `src/planet/paint-grid.ts` with `src/planet/paint.wgsl` bring them into the terrain.

![The Terrain tab with the brush ring on the ground](../images/paint-tool.webp)

*The outer ring is the brush radius; the inner ring is where the soft edge begins.*

For steps, see [Paint the land](../how-to/paint-the-land.md).

## What it does

Press and drag to paint. One press to release is one undo step. The pointer shows a ring with the radius and, if the edge is soft, where the fade begins.

![A painted mountain with ridges, gullies and snow](../images/paint-result.webp)

*A mountain placed with one click.*

### Controls on both tabs

| Control | Range | Default | Notes |
|---|---|---|---|
| Radius ([ ]) | 2 m to 200 km, logarithmic | 100 m (Mountain: 4 km, kept separately) | `[` divides and `]` multiplies by 1.25. |
| Soft edge | 0% to 100%, step 5% | 60% | Share of the radius over which the brush fades out. |
| Strength | 5% to 100%, step 5% | see below | Each brush remembers its own. Hidden for Mountain. |

### Terrain tab

| Brush | What it does | Default strength | With `Shift` |
|---|---|---|---|
| Raise | Each stamp adds strength × 2% of the radius, at most strength × 200 m. Holding still repeats every 100 ms. | 50% | Lowers |
| Lower | As Raise, downwards. | 50% | Raises |
| Smooth | Moves the ground towards an average over a quarter of the radius and takes out natural relief. | 50% | no change |
| Flatten | Moves the ground towards one height above sea level and takes out natural relief. | 100% | no change |
| Mountain | One click places one ridged massif. Dragging adds no more. | - | no change |
| Warmer | Each stamp adds up to 4 °C × strength. | 50% | Cools |
| Colder | Each stamp takes off up to 4 °C × strength. | 50% | Warms |

| Extra control | Shown for | Range | Default |
|---|---|---|---|
| Flatten to: **Stroke start** or **This height** | Flatten | - | Stroke start |
| Height | Flatten | -5000 to 8000 m | 100 |
| Peak height | Mountain | 10 to 6000 m, step 10 | 1500 |
| **New shape**, with the shape number | Mountain | - | Shape 1 |

Peak height is nominal: the ridge noise makes the summit vary around it. Within one shape the noise is fixed to the ground, so clicks side by side join into a range. A mountain only raises: overlapping ones take the higher result and do not add up.

### Biomes tab

| Control | Values |
|---|---|
| Biome | Rainforest, Savanna, Desert, Shrubland, Steppe, Temperate forest, Wetland, Boreal forest, Tundra, Alpine, Erase |
| Plants | Trees, Bushes, Grass |
| Plant density | More, Less, Natural |

Choosing a Biome makes the brush paint biomes; choosing Plants or Plant density makes it paint density. Strength (default 100% for both) is how much of the change a stamp applies. `Shift` erases: biomes and density return to natural.

**More** paints towards the densest the form grows, **Less** towards bare, **Natural** removes the override.

A painted biome brings its climate, which then drives plants, clouds, snow and the air's temperature and humidity. It does not move the pressure, so lows, highs and wind stay as they were.

| Biome | Sea-level temperature (°C) | Moisture (0 to 1) |
|---|---|---|
| Rainforest | 27 | 0.85 |
| Savanna | 25 | 0.42 |
| Desert | 25 | 0.12 |
| Shrubland | 15 | 0.42 |
| Steppe | 9 | 0.38 |
| Temperate forest | 13 | 0.62 |
| Wetland | 12 | 0.80 |
| Boreal forest | 2 | 0.50 |
| Tundra | -9 | 0.45 |
| Alpine | -2 | 0.50 |

Temperature falls 6.5 °C per kilometre of height from the sea-level value. High ground still turns alpine under a painted biome. Painting a biome or temperature does not sink dry land into the sea.

### What follows from painting

- Raised ground of 150 m and more becomes rough like natural mountains, with gullies down its slopes and landforms of its own.
- Clouds, plants, roads and terrain update around the stroke. Rivers, lakes and roads re-solve their levels once the paint rests.
- Large stamps are finished over several frames.

## How it works

1. `src/paint/tool.ts` turns the drag into stamps spaced a quarter of the radius apart, at most 64 per pointer step, and spends about 4 ms per frame on them.
2. `src/paint/stroke.ts` writes a stamp into the level whose samples number at least 12 per radius (32 for Mountain). The falloff is `1 − smoothstep(1 − softness, 1, distance / radius)`.
3. `src/paint/store.ts` keeps sparse tiles of 33 × 33 samples on the six cube faces, on even levels from 2 to 18 (about 1.5 m between samples at level 18). Each tile has its own values and a sum that includes finer tiles, so coarse views see fine paint.
4. A sample has 24 channels (`src/paint/channels.ts`):

| Channels | Content | Storage | How levels combine |
|---|---|---|---|
| 0 | height added, m | f32 | add |
| 1 | share of natural relief removed | f32 | finer over coarser |
| 2 | temperature added, °C | f32 | add, limited to ±50 |
| 3 | moisture added (no brush writes it) | f32 | add, limited to ±1 |
| 4 to 13 | share of each of the ten biomes | byte | finer over coarser |
| 14 | share painted back to natural biomes | byte | finer over coarser |
| 15 to 23 | trees, shrubs, grass: share painted, share × density, share restored | byte | finer over coarser |

5. `src/planet/paint-grid.ts` samples the paint for every vertex of a terrain tile and its parent, and the painted slope about 200 m around it. `src/planet/paint.wgsl` unpacks this; `terrain.wgsl` and `biomes.wgsl` apply it. The CPU height field (`src/planet/terrain.ts`) does the same, so collisions match what is drawn.
6. Undo keeps each changed channel of each tile as it was.

## Interfaces

| Name | File | Notes |
|---|---|---|
| `PaintStore.at(dir)` | `src/paint/store.ts` | The 24 channels at a unit direction, or null. The array is reused. |
| `PaintStore.onChange` | `src/paint/store.ts` | Changed regions, a climate flag and tile ids. |
| `Stroke.stamp`, `Stroke.end`, `Brush` | `src/paint/stroke.ts` | Paint from code. `strength`: metres for raise, peak metres for mountain, degrees for temperature, 0 to 1 otherwise. |

The painted data is saved in the world file. See [World files](world-files.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 2, 200 000 | m | brush radius limits | `src/paint/stroke.ts` |
| 40 | °C | temperature limit per level from strokes | `src/paint/stroke.ts` |
| 0.25 | radius | stamp spacing | `src/paint/tool.ts` |
| 100 | ms | repeat of a held Raise or Lower | `src/paint/tool.ts` |
| 2, 18 | level | coarsest and finest paint tiles | `src/paint/store.ts` |
| 17 | MiB | paint beyond which new paint is refused | `src/paint/store.ts` |
| 8 | ms | slice of queued paint work | `src/paint/store.ts` |

## Cost

Sample data is capped at 17 MiB, which keeps all its copies, workers and GPU buffer included, under 60 MB. Frame time is not measured.

## Limits

- When paint memory is full the tab shows "Paint memory is full: undo, or erase with a larger brush." Only erasing on the Biomes tab still works; terrain brushes stop.
- There is no eraser for height or temperature. Use Undo, or paint the opposite way.
- Moisture cannot be painted on its own.
- Terrain above 6000 m is compressed towards a ceiling of 9000 m.
- A mountain cannot be moved after it is placed.
