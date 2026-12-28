# World files

A world is the set of changes made to the generated planet, plus the camera. It is autosaved in the browser and can be exported as a `.planet` file. The code is in `src/world/`; each part saves itself through the `Section` interface.

![The World tab with the name field and file buttons](../images/world-panel.webp)

*The World tab.*

For steps, see [Save and share a world](../how-to/save-and-share-a-world.md).

## What it does

### The World tab

| Control | Action |
|---|---|
| Name | The world's name, used as the file name. An empty name becomes "Untitled world". |
| New… | Asks "Discard this world and start a new one?", then **Discard and start new** or **Cancel**. |
| Export | Downloads `<name>.planet`. |
| Import… | Opens a `.planet` file and replaces the world. |
| Status | "Not saved yet" or "Saved *time*", followed by ", unsaved changes" when there are any. |

Problems are shown below the status.

### What is saved

| Saved | Not saved |
|---|---|
| Name | Undo history |
| Hand changes to rivers, lakes, islands and roads, and towns | Generated terrain, rivers and lakes that were not changed |
| Painted data | Panel position and open tab |
| Weather settings and time | Settings tab choices |
| Air (atmosphere) settings | |
| Camera position, orientation, walking and clocks | |

### Autosave

- A save is written 2 s after the first unsaved change; later changes do not postpone it. A hidden page saves at once.
- Camera movement is checked every second. A move alone updates only the camera record.
- Storage is IndexedDB: database `planet-world`, object store `world`, keys `world` (`revision`, `at` in ms since 1970, `file`) and `camera` (`revision`, `camera`). The newer camera is used if its revision matches.
- Storage is per browser and per site origin.
- If another tab of the site saved since this page loaded, autosave stops here and the panel says so. Export to keep this world, or reload.
- If the stored world cannot be read, it is kept and autosave stops until you start a new world or import one.
- A browser that does not answer within 5 s counts as a failed load.
- A failed write leaves the last good save.

### Import

Import changes nothing if it fails. It rejects:

| Cause | Message |
|---|---|
| Not gzip, or cut off | "This is not a world file, or it is damaged or incomplete." |
| Wrong magic number | "This is not a world file." |
| Another format version | "This world file has format version N; this build reads only version 2." |
| Broken contents | "This world file is damaged or incomplete." |
| Another planet seed | "This world is of another planet (seed N)." |
| Unknown section | "This world has a part this build does not know: *key*." |

A section missing from a file leaves that part of the planet untouched.

## How it works

The file is a gzip stream of the following, little endian (`src/world/file.ts`):

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | magic `0x544e4c50` (the bytes `PLNT`) |
| 4 | 4 | format version, `2` (u32) |
| 8 | 4 | length of the JSON in bytes (u32) |
| 12 | length | UTF-8 JSON |
| 12 + length | rest | binary parts, end to end |

### Top-level JSON

| Field | Type | Meaning |
|---|---|---|
| `format` | string | `"planet-world"` |
| `version` | number | `2` |
| `name` | string | world name |
| `camera` | object | see below |
| `planets` | array | exactly one entry |
| `planets[0].seed` | integer | the planet seed (`TERRA.seed`, currently 1) |
| `planets[0].sections` | object | by section key: `{ json, binary }` |

`binary` maps a part name to `[offset, size]` in bytes, with the offset counted from the end of the JSON.

### `camera`

| Field | Meaning |
|---|---|
| `frame` | `"surface"`, `"planet"` or `"system"` |
| `position` | 3 numbers, metres, in that frame |
| `orientation` | quaternion, 4 numbers |
| `walking` | boolean |
| `time` | clock, seconds |
| `weatherTime` | time the weather has run, seconds |

See [Navigation](navigation.md) for the frames.

### Section `features` (`src/vector/section.ts`)

Features are stored with their solved levels, so they load the same whatever has been generated around them. Only features changed by hand are included. Positions are unit direction vectors; lengths are metres.

| `json` field | Content |
|---|---|
| `next` | next id to give out |
| `removed` | ids of generated features that were deleted |
| `nodes` | arrays `[id, x, y, z, level, natural]`; an unsolved level is `null` |
| `curves` | rivers and roads, see below |
| `areas` | lakes and islands, see below |

Hand-made ids start at 2^40; smaller ids are generated features that were edited.

| Curve field | Meaning |
|---|---|
| `id` | id |
| `kind` | `"river"` or `"road"` |
| `from`, `to` | node ids; rivers flow from `from` to `to` |
| `controls` | flat array of xyz: the points between the nodes, `3 × pieces − 1` of them |
| `width` | water or roadway width |
| `footprintWidth` | width including banks or roadsides |
| `profile` | roads only, see below |
| `flow` | m³/s, 0 for roads |
| `natural` | level the curve would end at without constraints, or `null` |
| `excess` | how far below that level a river starts |
| `town` | id of the town whose street this is; optional |
| `step` | longest piece the curve is built in, m, for a straight street; optional |
| `minor` | a side street, left out of distant tiles; optional |
| `cut` | id of the town whose streets cut this piece from a longer road; optional |

| Area field | Meaning |
|---|---|
| `id` | id |
| `outline` | flat array of xyz: 3 points per piece of a closed spline |
| `island` | boolean |
| `bankWidth` | bank outside the outline |
| `height` | islands only: rise above the water |
| `z` | water level (for an island, of the water around it) |
| `shore` | level the shore gives a lake |
| `loweredBy` | id of the river that lowered `z`, if any |

| `profile` field | Values |
|---|---|
| `surface`, `shoulderSurface` | `"dirt"`, `"gravel"`, `"asphalt"`, `"concrete"`, `"cobbles"` |
| `forward`, `backward` | whole numbers, at least 1 together |
| `laneWidth` | above 0 |
| `shoulder`, `median` | 0 or more |
| `centre`, `lane`, `edge` | `{ colour: "white" \| "yellow", pattern: "none" \| "solid" \| "dashed" \| "double", width }`, width above 0 |
| `drive` | `"right"` or `"left"` |
| `rails` | `"none"`, `"auto"` or `"both"`; optional, missing means none |

Binary part `z`: f64, two arrays end to end, both in curve order. The first holds the level at each point of every curve's refined polyline. The second, of the same length, holds the half width of each road point's graded side; it is 0 for rivers.

### Section `towns` (`src/towns/section.ts`)

`json` is an array with one entry for each town. Positions on a town's plane are metres east and north of its `origin`.

| Town field | Content |
|---|---|
| `id` | id |
| `origin` | unit direction, xyz |
| `outline` | flat array of xyz: 3 points per piece of a closed spline |
| `layout` | `"growth"`, `"farmland"` or `"cells"` |
| `seed` | integer |
| `settings` | `houses`, `closeness`, `farms`, `steepest` (rise over run), `water`, `high`, `middle` (`"none"`, `"green"`, `"church"`), `yards`, `fields`, `borders` (`"none"`, `"fences"`, `"hedges"`, `"both"`); the last three are optional, missing means 0, 0 and none. For farmland: `fieldSize` (m), `farmed`, `pasture`, `steepest`, `borders`, `bordered`, `farmsteads`, `farmDensity` (per km²), `farmsByRoads`, `tracks`, `tracked`, `woods`, `wooded`, `woodSize` (m); `farmsteads`, `tracks` and `woods` are true or false. For cells: `cellSize` (m), `disorder`, `square` (true or false), `gates`, `plotWidth` (m), `filledMiddle`, `filledEdge`, `steepest`, `gardens`, `fields`, `borders` |
| `looks` | `storeysFrom`, `storeysTo`, `storeyHeight`, `pitch`, `chimneys`, `wall` (`"boards"`, `"plaster"`, `"stone"`, `"timber"`), `wallColour`, `roofColour`, `variety`, and optionally `palette`, up to 12 colours |
| `trees` | share of the trees kept |
| `clearing` | flat array of x, y on the town's plane |
| `cuts` | the roads its streets cut, as they were: `{ curve, start, end }`, the curve as above, `start` and `end` as xyz |
| `problem` | why nothing was made, or `null` |
| `lots`, `plots`, `borders` | how many of each in the binary parts are this town's |

The binary parts are f64, the towns' records one after another in the order of `json`.

| Part | Numbers each | Content |
|---|---|---|
| `lots` | 8 | x, y, yaw, width, depth, storeys, kind, seed. Kinds from 0: house, large, barn, shed, church, row, back, inn |
| `plots` | 7 | x, y, yaw, width, depth, kind, seed. Kinds from 0: lawn, garden, meadow, wheat, barley, rapeseed, ploughed, cobbles, yard |
| `borders` | 5 | from x, y, to x, y, kind: 0 fence, 1 hedge |

`plots` and `borders` are optional: a world without them has none. The yaw is in radians from east, counterclockwise. The streets are saved in `features`. See [Towns](towns.md).

### Section `paint` (`src/paint/section.ts`)

| Part | Content |
|---|---|
| `json.tiles` | arrays `[face, level, x, y, mask]`; bit *c* of `mask` says channel *c* is present |
| binary `samples` | for each tile in order, each present channel in ascending order: 33 × 33 values. Channels 0 to 3 are f32, 4 to 23 are bytes (255 = 1). |

Sums for coarser levels are rebuilt on load. See [Painting](painting.md) for the channels. Saving waits for queued paint work.

### Section `weather` (`src/weather/index.ts`)

| Field | Meaning | Default |
|---|---|---|
| `seed` | weather seed | 0 |
| `humidity` | -1 dry to 1 humid | 0 |
| `temperature` | degrees above normal | 0 |
| `stability` | -1 unstable to 1 stable | 0 |
| `wind` | factor on winds | 1 |
| `speed` | factor on weather time | 1 |
| `paused` | boolean | false |
| `offset` | offset of weather time | 0 |
| `windShift` | how far the winds have carried small clouds | 0 |

Every field must be present with the right type. See [Weather](weather.md).

### Section `air` (`src/sky/air.ts`)

| Field | Range | Earth default |
|---|---|---|
| `density` | 0 to 20 | 1 |
| `colour` | 3 numbers 0 to 1 | gas scattering ratio |
| `falloff` | 0.5 to 50 km | 8 |
| `dust` | 0 to 100 | 1 |
| `dustColour` | colour | white |
| `dustAbsorption` | 0 to 1 | 0.1 |
| `dustFalloff` | 0.5 to 50 km | 1.2 |
| `glow` | 0 to 0.95 | 0.8 |
| `glowTint` | -0.3 to 0.3 | 0 |
| `absorb` | 0 to 20 | 1 |
| `absorbColour` | colour | ozone ratio |
| `absorbAltitude` | 0 to 100 km | 25 |
| `absorbThickness` | 1 to 100 km | 30 |
| `height` | 20 to 200 km | 100 |
| `ground` | 0 to 1 | 0.3 |
| `clouds` | boolean | true |
| `shafts` | boolean, missing means true | true |

See [Sky and atmosphere](sky-and-atmosphere.md).

## Interfaces

| Name | File | Notes |
|---|---|---|
| `Section` (`key`, `save`, `load`, `onChange`) | `src/studio/types.ts` | A part of a planet that saves itself. `load(null)` resets it. |
| `World` (`name`, `status`, `restore`, `resume`, `start`, `stop`, `newWorld`, `export`, `import`) | `src/world/index.ts` | Operations run one at a time. |
| `encode`, `decode`, `WorldDocument` | `src/world/file.ts` | The file format. |
| `readSaved`, `writeSaved` | `src/world/store.ts` | IndexedDB. |

To save a new kind of data, add a `Section` to the list given to `World` in `src/globe.ts`. Files that contain it are rejected by builds that do not know the key.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 2 | - | format version | `src/world/file.ts` |
| 2000 | ms | delay before autosave | `src/world/index.ts` |
| 1000 | ms | camera check interval | `src/world/index.ts` |
| 5000 | ms | storage patience | `src/world/store.ts` |

## Cost

Not measured. File size grows with the number of edited features and painted tiles.

## Limits

- One world per browser and site. Keep others as files.
- One planet per file.
- No migration between format versions.
- A world only opens on a planet with the same seed. Changes to terrain generation can move the ground under saved features.
