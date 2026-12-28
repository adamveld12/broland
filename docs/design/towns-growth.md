# Towns: growth

A plan for villages that grow house by house over the land. Status: built. [Towns](../reference/towns.md) says how it works now, with the yards, fields, hedges and fences that were added to this plan.

This is the first of three town layouts, and the first pull request. It therefore also holds [the parts that all three share](#shared-parts). The other two are [cells](towns-cells.md), second, and [the street field](towns-street-field.md), third.

## What was asked for

Cities, towns and villages made with the vector tools that already shape the land. As with the lake tool, you draw a closed outline. The engine then fills it with a random town, whose settings change the look, feel, shape and height of the buildings.

| Decision | Choice |
|---|---|
| Layout | Three modules, picked in the panel by what the place needs, instead of one that does everything |
| Order | Growth, then cells, then the street field, each as its own pull request |
| Streets | Ordinary roads as soon as they are made. Changing the town's settings makes them again and discards edits by hand |
| Size | Cities of 2 km or more only with the street field |
| Buildings | Rural with growth, old European with cells, modern with the street field |

## The three layouts

| | Growth | Cells | Street field |
|---|---|---|---|
| Starts from | the land | a pattern of cells | a field of directions |
| Best at | hamlets and villages on slopes and shores | compact old towns | planned towns and cities |
| Follows the land | closely | leaves out what cannot be built on | bends streets along slopes and shores |
| After a small edit | much may move | nearby cells move | nearby streets and blocks move |
| Streets for its size | few | most | many |
| New layout code, lines | 600 | 500 | 1,000 |

The first proposal was the street field alone, with presets for villages, which is less code. Three modules were chosen instead, so that the method can be picked for the place. It also avoids asking one method for what it is bad at: no setting turns a field of streets into a hamlet on a slope.

## Why growth is one of them

- **It is the only one that starts from the land.** The other two lay a pattern over the ground and then remove what does not fit.
- **It suits what the engine has.** Terra is mostly slopes, shores and forest, and the bush plane game flies between small airfields. A village there should look as if it had a reason to be where it is.
- **It is the safest one to go first.** A village has few streets, so it stays far below [the limit on streets](#the-limit-on-streets) while the shared parts are new.

What speaks against it: it is the hardest to steer, and a small change can rearrange much of a village. [Stable places](#1-candidates) are there to soften that.

## Research

### Villages on arbitrary terrain

The method follows Emilien, Bernhardt, Peytavie, Cani and Galin 2012, [Procedural Generation of Villages on Arbitrary Terrains](https://inria.hal.science/hal-00694525v1/document). They note that methods for cities make the streets first and the plots after, which fails for scattered settlements: there a road attracts houses, and a new house extends the road. Their steps:

1. **Skeleton.** A random place is tried for a building. Several interests are scored there from −1 to 1. If any is −1 the place is impossible. Otherwise the score is the sum of the positive ones, weighted by the kind of village and building, and a random draw against it decides.
2. **Roads.** Each new building is joined to the outside world by the cheapest path. Existing road costs much less to follow, so paths merge by themselves.
3. **Plots.** Land is conquered outwards from the road, cell by cell, at a cost that depends on slope and direction.
4. **Houses.** A footprint is set beside the road and turned to it. A grammar then places doors and windows, and moves or drops those that the ground would cover.

| Interest | Shape of its score |
|---|---|
| Sociability | Too near a neighbour repels, a little further attracts, far away does nothing |
| Worship | The same, around a church |
| Accessibility | Best at a set distance from a road, impossible outside a range |
| Slope | Best at a set slope, impossible outside a range |
| Water | Falls with distance from the nearest water |
| Domination | High ground compared with its surroundings |
| Fortification | Within or near walls |

What the paper reports, and what it means here:

| Paper | Here |
|---|---|
| Plots of the generated villages have 4.29 sides on average, real ones 4.068 | The method gives believable layouts |
| 4 to 7 minutes for the skeleton, 7 to 13 for plots, on a 4096 × 4096 grid | Far too slow as it is. A 700 m village needs a grid of 88 × 88 at 8 m |
| Plots can be skipped if houses need no gardens of their own | They are skipped |
| About 150 parameters for each kind of village, named as its main limitation | Eight settings and three presets |
| Editing in real time is future work | A village is made again in a worker once an edit rests |

### Roads

The cheapest path follows Galin, Peytavie, Maréchal and Guérin 2010, [Procedural Generation of Roads](https://hal.science/hal-01381447): a search over a grid whose cost depends on slope in the direction of travel, curvature and water, and is infinite past a limit. The engine already uses that paper to choose between ground and bridge (`src/vector/bridge.ts`), so both agree on what a road avoids.

### Buildings

Shape grammars, after [CGA shape](https://doi.org/10.1145/1141911.1141931) by Müller and others 2006, turn a footprint into a mass, its walls into floors, and floors into bays with windows. [GPU Shape Grammars](http://gael.sourimant.free.fr/publis/2012/pg12.pdf) shows that the splitting and repeating can run in a shader. That is what is used here: a building is a few boxes and a roof, and its floors and windows are worked out for each pixel. It costs almost no memory, and memory is what this engine is short of.

### Set aside

| Idea | Why not |
|---|---|
| Voronoi plots around houses | The paper tried them: plots without structure, not in line with the road |
| A growth scenario over time, as war and then peace | More to set than it gives in a first version |
| Real models for each building | Memory, artwork, and no change of height or shape by slider |

## What the engine has today

| Part | What it means for towns |
|---|---|
| Closed outlines with handles, undo and picking (`src/editor/`) | The outline of a town is drawn like a lake |
| `VectorArea` is a lake unless `island` is set (`src/vector/types.ts`) | A town as a third kind would touch some thirty places that treat it as water. It gets a store of its own |
| Roads shape the ground, meet in junctions, bridge rivers and keep plants off (`src/roads/`, `src/vector/`) | Streets need nothing new to be drawn |
| `addCurve` solves the network and tells every listener on each call; `batch` does not cover it | Streets need a way in all at once |
| `joinRoads` makes at most 64 changes a call | Only for where the town meets other roads. Within the town, junctions are known |
| Plants come from a worker that knows rivers, lakes and roads (`src/plants/place.ts`). Distant forest is cleared in the terrain tiles (`src/planet/features.wgsl`) | Both have to learn of buildings, or trees stand in houses |
| Shadow maps take any caster (`src/globe.ts`) | Buildings join trees and bridges |
| GPU memory was last measured at 1,646 MB, with 1.5 GB as the aim | No textures of its own for buildings |
| Games ask `sim.trees`, `sim.rails` and `sim.collision` | Building queries have town, bounds and precise surface levels; response belongs to the game |

### Measured for this plan

With the engine's own `Network` and `pack`, outside the browser, on one Mac:

| What | Result |
|---|---|
| 104 streets on real ground, added one at a time | 460 ms, 202 solves of a street |
| The same, added together | 165 ms, 104 solves |
| 30,625 ground heights, 4 m apart over 700 m | 1.4 s, so about 0.35 s at 8 m |

The first row leaves out terrain tiles, meshes and plants, which are also told each time. The last row is why a layout runs in a worker.

## Shared parts

```mermaid
flowchart LR
  accTitle: From an outline to a town
  A[Outline, seed, settings] --> B[Layout in a worker]
  B --> C[Streets as roads]
  B --> D[Building lots]
  C --> E[Ground shaped by roads]
  E --> F[Buildings stood on the ground]
  D --> F
  D --> G[Plants cleared]
```

### The layout interface

A module is one function and the rows it adds to the panel. It works in metres on the plane that touches the planet at the town's origin. Over 1 km from there the planet falls away by 8 cm, so flat geometry is good enough for a 2 km city.

```ts
interface Layout<Settings> {
  readonly id: "growth" | "cells" | "streets";
  readonly title: string;
  readonly defaults: Settings;
  readonly fields: readonly Field[];
  generate(site: Site, seed: number, settings: Settings): Plan;
}

/** What the land offers; all of it can be used in a worker. */
interface Site {
  readonly outline: readonly Point[];
  height(x: number, y: number): number;
  /** Metres to the nearest water, negative in it. */
  water(x: number, y: number): number;
  /** Roads that were there before, and where they enter the outline. */
  readonly roads: readonly Polyline[];
  readonly gates: readonly Point[];
}

interface Plan {
  readonly nodes: readonly Point[];
  readonly streets: readonly { from: number; to: number; controls: readonly Point[]; profile: RoadProfile }[];
  readonly lots: readonly Lot[];
  /** Around the buildings: trees thin out inside. */
  readonly clearing: readonly Point[];
}

interface Lot {
  readonly x: number; readonly y: number; readonly yaw: number;
  readonly width: number; readonly depth: number;
  readonly storeys: number; readonly kind: BuildingKind; readonly seed: number;
}
```

The same site, seed and settings always give the same plan.

### Drawing and editing

- A **Structures** tab in the world editor, with the tools Select and Town. Outline, handles, double-click and Delete work as for a lake.
- Rows: Layout, preset, seed with a **New seed** button, the layout's own rows, then the buildings' rows. They are built from `src/studio/controls.ts`. A layout that is not built yet is not listed.
- While a point is dragged only the outline moves. The town is made again once nothing has changed for 200 ms, as roads do. An answer from the worker that is older than the last request is dropped.

### Streets

- They are ordinary curves with one new optional field, `town`, the id of their town. A street that is split or joined hands it on, as all other fields of a curve are.
- Making a town again removes the curves with its id, [mends the roads it had cut](#roads-that-a-town-cuts) and adds the new ones. Roads drawn by hand keep their shape.
- `VectorFeatures` gets one call that removes and adds many curves, solves once and reports once. Undo uses it too.
- Where a street meets a road that was there before, `joinRoads` makes the junction, which cuts that road in two.
- Changing a setting after streets were edited by hand discards those edits. The panel says so before the first such change, and undo brings them back.

### Roads that a town cuts

`joinRoads` puts two new curves in the place of a road that it cuts, and can bend them a little to meet the junction. Nothing joins them again when the street goes: today, deleting one arm of a junction leaves the others cut. Without a remedy, each new seed would leave more cuts in a road drawn by hand, and each piece takes room in the terrain tiles and among the road meshes.

- The town keeps every road it cuts as it was before. `joinRoads` already returns the curves it removed. The pieces are marked with the town's id in a second optional field, which is not `town`, as they are not its streets.
- Before a town is made again or deleted, its streets are removed, and then each cut road is mended:

| The pieces | What happens |
|---|---|
| Unchanged, and nothing else joins them | The road comes back exactly as it was |
| Changed by hand | Pieces that meet where only the town's streets joined become one curve again. It keeps the changes, and a point where the cut was |
| Another road has been joined to them | That junction stays. The other cuts are mended |
| Deleted by hand | They stay deleted |

- Junctions with roads drawn by hand are placed on the road itself, so that it does not bend.
- Removing, mending, adding and joining are one step in the undo history.
- The roads kept are saved with the town, so that this also works after a reload.

### Buildings

- One buffer of instances for each town: place, turn, half sizes, wall and roof height, kind, seed and colours, about 48 bytes. 500 buildings are 24 KB, sent once when the town changes.
- They are grouped into squares of 128 m with a bounding sphere, to skip what is out of view. Only a square's place relative to the camera is sent each frame.
- The mesh is a unit box with a plinth and a gabled or hipped roof. A wing is a second instance.
- The floor is at the highest ground under the footprint, and the plinth goes down to the lowest. The ground is not levelled. This also hides the small difference to coarser distant terrain.
- Walls are split into floors and bays in the shader. Windows are filtered over the pixel, as road paint is, so that they fade into the wall instead of shimmering.
- They are drawn in the pass with four samples, as bridges are, out to about 6 km. There an 8 m house is a little over one pixel high at 1080 lines. Safari runs that shader once for every sample; if this costs too much, buildings move to the pass with one sample.
- They cast shadows through the caster in `src/globe.ts`.

### Ground and plants

- The plant worker gets the footprints. Grass stays out of them, and trees and shrubs keep their crown clear of the walls.
- The clearing around the buildings thins trees to a share set in the panel. It is packed for terrain tiles as an area that shapes nothing, so distant forest thins in step. It is one outline for the town and not one for each house, as tiles have little room.
- When the ground is painted, or a road is moved, buildings there are stood on it again. One that a road now runs through is not drawn, and returns if the road moves away.

### Saving

A section `towns` in the [world file](../reference/world-files.md):

| Part | Content |
|---|---|
| JSON, for each town | id, origin, outline, layout, seed, settings, clearing, and the roads it cut as they were |
| Binary | the lots |

The lots are saved, and not only the settings that made them, for the reason that features are saved with their levels: a later change to a layout must not move houses onto streets in an old world. Streets are saved with the other roads.

Old worlds load as before, as a missing section leaves that part untouched. A build without towns refuses a world that has this section, which is how world files work today. No migration is needed.

### The limit on streets

A terrain tile holds 2,048 segments of features, of which curves may use 1,792 (`src/vector/shape.ts`). What does not fit is left out **without a word**: the ground loses the shape and colour of some streets. The fullest tile is not the largest one but the one of about 400 m, as it holds every point of its streets twice, once for itself and once for the next coarser tile.

| Streets | Largest round town that fits | Its streets |
|---|---|---|
| Blocks of 60 × 60 m | 520 m | 6.2 km |
| Blocks of 120 × 80 m | 720 m | 7.0 km |

These are for empty land. Rivers and roads that are already there use the same room. Length alone does not tell, as a street is halved until its pieces are at most 10 m: 60 m gives 8 pieces, and so does 80 m.

So the limit is checked by counting. Before a plan is used, its streets are packed with what is already there, for the tiles around the town. If any would be full, nothing is made and the panel says why. Otherwise the panel shows how much of the room the town takes.

## The growth layout

### 1. Candidates

The land is sampled on a grid of 8 m: height, slope, water and existing roads. Every grid cell of the plane is one possible place for a house, moved within its cell by a random offset. Offset, order and draw come from the seed and the cell's address, counted from the town's origin, which is set once when the outline is drawn. A longer outline thus adds candidates and leaves the others as they were.

### 2. First road

If roads enter the outline, they are the start. If none does, one track is laid through the best place for the village's middle, to two points on the outline, along the cheapest way. Its ends are ordinary road ends, so you can draw on from there.

### 3. Growth

1. Set the church or green, if the preset has one, at the best place near the middle.
2. Take candidates in order. Reject those that are impossible.
3. Score the rest, and accept each by its draw.
4. If the house is further than 25 m from a road, add the cheapest path to one.
5. Repeat over the remaining candidates until there are as many houses as asked for, or nowhere is left.
6. Set farms last, at the edge, with more room.

A place is impossible if it is in water, less than 8 m from it, less than 1.5 m above its level, outside the outline, on a road, or if the ground falls by more than 2.5 m under the house.

| Interest | Used for |
|---|---|
| Sociability | Houses, with a distance of its own for farms |
| Middle | Church or green, in the place of worship in the paper |
| Accessibility | All |
| Slope | All |
| Water | The Shore preset, and a slider |
| Domination | The Hill preset, and a slider |

### 4. Paths

An A* search over the same grid, with steps to 16 directions. The cost is length, plus slope along the way up to the limit of a loose road (15%), plus turning. Water is crossed only where a bridge or ford would be allowed. Existing road costs a tenth. The path is thinned to a few points and becomes a spline with `through` in `src/editor/spline.ts`. Tracks and gravel roads use the presets that exist.

### 5. Houses

Each house turns to the nearest road and moves to its setback. If it touches a road or another house it is made smaller once, then dropped.

### Where this differs from the paper

| Paper | Here | Why |
|---|---|---|
| Every building gets a road | Only one further than 25 m from a road | Otherwise each house makes a junction |
| Plots by conquest | None; the yard is the clearing | The slowest step, and nothing draws plots yet |
| Doors and windows move to avoid the ground | The plinth stands above the ground everywhere | Simple, and no window is ever covered |
| Loops are added for each building | One pass at the end, for places close by air but far by road | Fewer short streets |
| About 150 parameters | Three presets of eight settings | It has to be usable in a panel |

### Settings

| Row | Range | Village | Shore | Hill |
|---|---|---|---|---|
| Houses | 3 to 400 | 60 | 40 | 25 |
| Closeness | 0 to 1 | 0.5 | 0.7 | 0.4 |
| Farms | 0 to 1 | 0.2 | 0 | 0.3 |
| Steepest ground | 5 to 40% | 20 | 20 | 35 |
| Pull of water | 0 to 1 | 0.2 | 1 | 0 |
| Pull of high ground | 0 to 1 | 0 | 0 | 0.8 |
| Middle | none, green, church | church | none | church |
| Trees kept | 0 to 1 | 0.3 | 0.2 | 0.5 |

These are first guesses, to be tuned by looking.

## Rural buildings

| Kind | Footprint | Storeys | Roof |
|---|---|---|---|
| House | 7–11 × 8–14 m, some with a wing | 1 to 2 | gabled, 30–45° |
| Large house | 10–14 × 12–16 m | 2 to 3 | gabled or hipped |
| Barn | 10–16 × 16–30 m | 1 high one | gabled, 20–35° |
| Shed | 3–5 × 4–6 m | 1 | gabled or flat |
| Church | 9–12 × 20–28 m, with a tower | 1 high one | gabled, 45–55° |

Rows for all kinds: storeys from and to, storey height, roof pitch, chimneys, wall material (timber boards, plaster, stone), a palette of wall and roof colours, and how much buildings differ.

## Cases to handle

| Case | What happens |
|---|---|
| The outline is all water or too steep | No town. The panel says so |
| It crosses a river | Houses on both sides. The road decides on a bridge or ford as roads do |
| It crosses a road drawn by hand | The road is the first road |
| Two towns overlap | Buildings of the later one leave out the footprints of the earlier. Streets join |
| An outline that crosses itself | It is refused, with a message |
| The town is deleted | Its streets go too, and the roads it cut are mended. Undo brings all of it back |
| Another world than Terra | The tab is not there. Only Terra has roads and an editor for them |

## Not in it

- Automatic collision response. `sim.collision` now supplies building contacts and sweeps; planes and cars must apply their own response.
- Interiors, lit windows at night, smoke, people and traffic.
- Buildings placed or changed one by one.
- Towns that the planet makes by itself.

## Work

One pull request, `feat/towns-growth`, opened early as a draft.

| Commit | Files | Lines |
|---|---|---|
| `feat(vector): add and remove many curves at once, and mend cut roads` | `src/vector/`, `src/roads/join.ts`, `src/editor/history.ts` | 200 |
| `feat(towns): draw, save and undo a town` | `src/towns/index.ts`, `tab.ts`, `section.ts`, `src/editor/`, `src/globe.ts` | 750 |
| `feat(towns): grow a village over the land` | `src/towns/layout.ts`, `worker.ts`, `growth.ts`, `paths.ts` | 750 |
| `feat(towns): rural buildings` | `src/towns/buildings.ts`, `buildings.wgsl` | 700 |
| `feat(plants): keep buildings clear` | `src/plants/`, `src/vector/shape.ts`, `src/planet/features.wgsl` | 150 |
| `docs(towns): how to make a town` | `docs/how-to/`, `docs/reference/` | 130 |

About 2,700 lines and 2 to 3 million tokens. The guess is from this repository: the agent that built bridges used about 680,000 tokens for some 1,050 lines, and looking at the result comes on top.

Plain boxes come first, so that the outline, the worker, saving and undo work before anything is made pretty.

## Checks

| What | How |
|---|---|
| Every commit | `bun run check` |
| Looks | One place before and after: a slope by a lake, from the ground and from 500 m up |
| Land | An outline across a river, on a steep hill, and on a shore |
| The limit | The fullest village allowed, seen from where one tile of about 400 m covers it. No street may be missing |
| Editing | Undo and redo after each kind of change; a street moved by hand; a road drawn before and after |
| Cut roads | A new seed 5 times across a road drawn by hand, then delete the town: the road is as it was at the start |
| Saving | Save and reload, and a world from before towns |
| Cost | GPU time and memory before and after, in Chrome and Safari: 7 ms a frame, 2.5 GB |
| Main thread | The longest frame while a village is made |

## Sources

- Emilien, Bernhardt, Peytavie, Cani, Galin 2012, [Procedural Generation of Villages on Arbitrary Terrains](https://inria.hal.science/hal-00694525v1/document), The Visual Computer 28
- Galin, Peytavie, Maréchal, Guérin 2010, [Procedural Generation of Roads](https://hal.science/hal-01381447), Computer Graphics Forum 29
- Müller, Wonka, Haegler, Ulmer, Van Gool 2006, [Procedural Modeling of Buildings](https://doi.org/10.1145/1141911.1141931), ACM Transactions on Graphics 25. Known here from summaries, not read in full
- [GPU Shape Grammars](http://gael.sourimant.free.fr/publis/2012/pg12.pdf) 2012. Read in part
- Bruneton and Neyret 2008, "Real-time rendering and editing of vector-based terrains", which the engine's features follow
