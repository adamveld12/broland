# Towns

Towns are closed outlines that a layout fills with streets, buildings, yards, fields, fences and hedges. There are two layouts: growth, which makes villages that follow the land, and farmland, which fills a wider area with fields, lone farms, tracks and woods. The code is in `src/towns/`.

![Houses in fenced and hedged yards along dirt tracks, with a church by the main road](../images/town-village.webp)

*The middle of a village, with lawns, gardens, fences and hedges round the houses.*

![Hundreds of green, straw and brown fields to the horizon, with lone farms, a dirt track and patches of trees](../images/town-farmland.webp)

*Two farmlands side by side, from 260 m up. The land's own trees stay in the woods between the fields.*

To make one, see [Make a town](../how-to/make-a-town.md). For picking and dragging points, see [Editor](editor.md). The planet has no generated towns: every outline is drawn by hand. Why it works this way is in [Towns: growth](../design/towns-growth.md).

## What it does

### Drawing and editing

Open edit mode with `V` and choose the **Towns** tab.

| Tool | Key | Action |
|---|---|---|
| Select | `Esc` | Pick a town by its outline, drag points and handles, double-click the outline to add a point. |
| Town | `T` | Click to place points. `Enter`, a double-click or a click on the first point finishes. `Backspace` removes the last point. `Esc` cancels. |

- A town needs at least three points. After it is drawn, the tool returns to Select, the town is selected and the next one gets a new seed.
- **Delete point** and `Delete` or `Backspace` remove the selected point. **Delete town** and `Shift+Delete` remove the whole town.
- A town is made once nothing about it has changed for 200 ms.
- Making a town again, with its streets, is one step to undo.

### The panel

**Kind** is **Village** (the growth layout) or **Farmland**. Choosing a kind takes its first preset, Village or Mixed. The heading reads **New town** or **Selected town**. With a town selected, a change applies to that town. Otherwise it applies to towns drawn from then on.

Preset, Seed and the rows under Buildings are there for both kinds. The other rows below are a village's; farmland has [its own](#farmland).

| Field | Values | Default | Meaning |
|---|---|---|---|
| Preset | Custom or a preset of the kind | Village, Mixed | Sets the rows of the kind, and for a village Trees kept. Shows Custom when they match no preset. |
| Seed | 0 to 4294967295 | random | The same land, seed and settings give the same village. **New seed** draws another, below a million. |
| Houses | 3 to 400 | 60 | Dwellings asked for. A farm counts as one. |
| Closeness | 0 to 1 | 0.5 | How near to one another the houses stand. |
| Farms | 0 to 1 | 0.2 | Share of the dwellings that are farms. |
| Pull of water | 0 to 1 | 0.2 | How strongly houses go to the water. |
| Pull of high ground | 0 to 1 | 0 | How strongly houses go to ground above its surroundings. |
| Trees kept | 0 to 1 | 0.3 | Share of the trees that stay between the buildings. |
| Steepest ground | 5 to 40% | 20 | Steepest ground to build on. |
| Middle | None, Green, Church | Church | What the village gathers round. |
| Yards | 0 to 1 | 0.9 | Share of the houses with a yard. |
| Fields | 0 to 1 | 0.7 | Share of the free land in the outline that is farmed. |
| Borders | None, Fences, Hedges, Both | Both | What runs along the sides of yards and fields. |

Under **Buildings**:

| Field | Values | Default |
|---|---|---|
| Storeys from, Storeys to | 1 to 4 | 1, 2 |
| Storey height | 2.2 to 4 m | 2.8 |
| Roof pitch | 15 to 60° | 38 |
| Chimneys | on, off | on |
| Walls | Boards, Plaster, Stone | Boards |
| Wall colour, Roof colour | any colour | grey-brown, dark red-brown |
| Variety | 0 to 1 | 0.5 |

A change of the outline, the seed, the storeys or a setting makes the streets and everything else again, and discards changes made to the streets by hand. The panel warns of this when the selected town has such changes. A change of Trees kept or of another row under Buildings keeps the layout.

Below the rows the panel shows **Growing…**, the reason why nothing was made, or the number of buildings and the share of the [room for streets](#the-limit-on-streets) that the town takes. For farmland it shows the numbers of fields and farms, and the share of the room if it has tracks.

### Presets

| Setting | Village | Shore | Hill |
|---|---|---|---|
| Houses | 60 | 40 | 25 |
| Closeness | 0.5 | 0.7 | 0.4 |
| Farms | 0.2 | 0 | 0.3 |
| Steepest ground | 20% | 20% | 35% |
| Pull of water | 0.2 | 1 | 0 |
| Pull of high ground | 0 | 0 | 0.8 |
| Middle | Church | None | Church |
| Yards | 0.9 | 0.6 | 0.6 |
| Fields | 0.7 | 0.2 | 0.5 |
| Borders | Both | Fences | Hedges |
| Trees kept | 0.3 | 0.2 | 0.5 |

A preset does not change the rows under Buildings.

### Farmland

| Field | Values | Meaning |
|---|---|---|
| Field size | 30 to 250 m | Usual side of a field. Fields are smaller where something is in their way, and larger than asked where an area would need more than 2,000. |
| Farmed | 0 to 1 | Share of the land outside the woods that is farmed. |
| Pasture | 0 to 1 | Share of the fields that are pasture rather than crops. |
| Steepest ground | 5 to 40% | Steepest ground that is farmed. |
| Borders | None, Fences, Hedges, Both | What runs along the sides of fields. |
| Bordered sides | 0 to 1 | Share of the fields' sides that have a border. |
| Farms | on, off | Lone farms. |
| Farms per km² | 0.5 to 10 | How many farms. |
| Near roads | 0 to 1 | How strongly roads draw the farms. |
| Tracks | on, off | Dirt tracks from the farms to the nearest road or track. |
| Farms with a track | 0 to 1 | Share of the farms that get one. |
| Woods | on, off | Patches of land left as it grows. |
| Share | 0 to 0.6 | Share of the outline that is wood. |
| Size | 50 to 600 m | Usual width of a wood. |

The rows under a switch are hidden while it is off.

| Setting | Mixed | Pasture | Crops |
|---|---|---|---|
| Field size | 90 m | 120 m | 160 m |
| Farmed | 0.85 | 0.75 | 0.95 |
| Pasture | 0.4 | 0.95 | 0.1 |
| Steepest ground | 25% | 35% | 20% |
| Borders | Both | Both | Hedges |
| Bordered sides | 0.6 | 0.8 | 0.3 |
| Farms per km² | 3 | 1.5 | 1 |
| Near roads | 0.5 | 0.3 | 0.8 |
| Farms with a track | 1 | 1 | 1 |
| Woods: share, size | 0.15, 200 m | 0.25, 250 m | 0.05, 150 m |

All three presets have farms, tracks and woods on.

Farmland is laid out in an outline up to about 3 km across: fields and pastures on ground no steeper than asked, borders along a share of their sides, lone farms drawn towards roads, dirt tracks from them to the nearest road or track, and woods left as they grow. No village, green or church is made, and no clearing: the trees stay. The buildings and plots of other towns are kept clear of, so the outline may go round a village.

### How a village is laid out

1. The land in the outline is sampled every 8 m: height, slope, water and roads. Each cell is one possible place for a house.
2. Roads that reach into the outline are the start. If none does, a gravel road is laid through the best place for the middle, to two points on the outline.
3. A church or a green, 18 m square, is set near the middle, if asked for.
4. Places are taken in an order that comes from the seed. Each is scored for slope, nearness to a road, neighbours, the middle, and the two pulls, and accepted by a draw. Farms come last and prefer the edge.
5. A house further than 25 m from a road gets a track to one, along the cheapest way. Tracks and the first road climb at most 15%, and cross at most 60 m of water. The first road may climb twice as much where it would else not get out.
6. Places near by air but far by road are joined.
7. Yards, fields, fences and hedges are laid in what is left.

A building stands only where the ground falls by at most 2.5 m under it and is no steeper than asked, at least 8 m from water and 0.7 m above its level. Houses keep at least 5 m apart, more where Closeness is low, and the buildings of farms 8 m.

### Buildings

| Kind | Footprint | Height in storeys | Roof |
|---|---|---|---|
| House | 7–11 × 8–14 m, some with a lower wing behind | Storeys from to Storeys to | gabled |
| Large house (about one in eight) | 10–14 × 12–16 m | Storeys to | gabled or hipped |
| Barn, on a farm | 16–26 × 10–14 m | 1.6 | gabled, 20–35° |
| Shed, on some farms | 3–5 × 4–6 m | 0.85 | gabled or flat |
| Church, with a tower | 9–12 × 20–28 m | 2.2 | gabled, 45–55° |

- A house that does not fit is tried at three quarters of its size.
- Roof pitch is that of the houses, a few degrees either way.
- The floor is at the highest ground under the building, and a plinth reaches below the lowest. The ground is not levelled.
- When the ground changes, buildings are stood on it again. One that a road then runs through is not drawn.
- Windows are worked out for each pixel. Buildings are drawn to 6 km and cast shadows.

### Plots and borders

A plot is a rectangle of worked ground: a yard or a field. A village has at most 124, yards first and then the largest fields; farmland has at most 2,000.

| Plot | Looks | Grows |
|---|---|---|
| Lawn | short grass | grass to 0.35 m, trees |
| Garden | rows of soil and green, 1.2 m apart | low plants and a few shrubs, to 0.8 m |
| Meadow | green | grass to 0.7 m |
| Wheat, barley | straw, muted | grain to 1 m |
| Rapeseed | yellow | nothing |
| Ploughed | brown, with furrows | nothing |

**Yards.** A share of the houses, farmhouses included, get one. It grows from the walls until a building, another yard, a road, the green or water is in the way, aiming 4 to 8 m past each side, 10 to 18 m behind and out to the street. A yard under 1.5 times the footprint of its house is dropped. About 30% of the yards of houses are gardens, the rest lawns. A farm has a lawn of about 35 × 45 m round its house, barn and shed.

**Fields.** One patchwork covers the free land of the outline, in the direction of the longest street, or else of the outline's longer axis. A rectangle around the outline is cut into pieces with sides of about 45 to 110 m, down to about 16 m where something is in the way. Small neighbours that fit are made one. Ground steeper than 25% is not farmed. Fields is the share of these pieces that is farmed; small ones and those far from the middle are left out first. Of the crops, about 40% are meadow, 25% wheat, 15% barley, 15% ploughed and 5% rapeseed, and neighbours differ where the draws allow. A field has a darker green edge.

**Borders.**

| Choice | Yards | Fields |
|---|---|---|
| None | nothing | nothing |
| Fences | fences | about half of the meadows fenced all round |
| Hedges | about 30% hedged, the rest fenced | about 60% of the sides hedged |
| Both | as Hedges | some meadows fenced, about 60% of the other sides hedged |

A side that two plots share has one line. A yard has a gate 1.5 m wide before the door (4 m on a farm), and a field one of 4 m in one side. Lines stop at roads, buildings and water.

Fences are about 1.1 m high, of rails, or of pickets round some yards. Hedges are about 1.3 m high, 0.9 m round yards. Seven in ten hedges of 30 m or more have something standing every 9 to 17 m: six in ten are small round trees, 5 to 8 m high, the rest bushes of 2.5 to 3.5 m. Hedges and their trees are drawn to 5 km, fences to 1.2 km.

### Plants

- Grass keeps 0.2 m from walls. Trees and shrubs keep their crown plus 0.5 m away.
- Inside a line about 20 m round the buildings and yards, Trees kept of the trees stay, and more of the shrubs. Tall shrubs are left out there. Distant forest thins to match.
- On a plot only what the table above names grows.

### The limit on streets

A terrain tile holds a limited number of segments of rivers and roads, 1,792 for the two together. Before a village is used, its streets are counted with what is there already. If a tile would be full, no village is made and the panel says so. Otherwise the panel shows the share that the fullest tile takes.

A tile also holds at most 4,096 plots, of all the towns in it together: enough for two of the fullest farmlands side by side. Where there are more, the narrowest are left off the ground.

### Roads a town cuts

Streets are ordinary [roads](roads.md). Where one meets a road that was there, the two make a junction, which cuts that road. The town keeps the road as it was.

Before the town is made again or deleted, its streets are removed and the road is mended:

| The pieces | What happens |
|---|---|
| Unchanged, and nothing else joins them | The road comes back as it was. |
| Changed by hand | Pieces that only the town's streets had parted become one road again, with the changes. |
| Another road has been joined to them | That junction stays. |
| Deleted by hand | They stay deleted. |

## How it works

1. **Towns** (`src/towns/index.ts`): keeps each town as made and what has been asked of it since. When a change has rested, it sends the outline, the settings and the features around to a worker. An answer older than the last request is dropped.
2. **Layout** (`src/towns/worker.ts`, `growth.ts`, `farmland.ts`, `paths.ts`): works in metres on the plane that touches the planet at the town's origin (`plane.ts`). Paths are found by an A* search, after Galin and others 2010. The growth follows Emilien and others 2012.
3. **Plots** (`src/towns/plots.ts`): yards grow side by side, fields are cut from rectangles, and lines are laid once along shared sides.
4. **Streets** (`src/towns/streets.ts`): adds them as roads and joins them, and takes them away again.
5. **Buildings** (`src/towns/buildings.ts`, `buildings.wgsl`): a few boxes and a roof for each, stood on the ground over several frames.
6. **Borders** (`src/towns/borders.ts`, `borders.wgsl`): short pieces along each line, stood on the ground the same way.
7. **Ground** (`src/vector/shape.ts`, `src/planet/features.wgsl`): colours the plots and thins distant forest. Plots do not change the height.
8. **Saving** (`src/towns/section.ts`): buildings, plots and borders are stored, so a later change to a layout moves nothing in an old world. See [World files](world-files.md#section-towns-srctownssectionts).

## Interfaces

| Name | File | Notes |
|---|---|---|
| `Town`, `TownDraft`, `GrowthSettings`, `FarmSettings`, `Looks`, `Lot`, `Plot`, `Border` | `src/towns/types.ts` | Positions are metres east and north of the town's origin. |
| `Layout`, `Site`, `Plan` | `src/towns/types.ts` | A layout is a function of site, seed, settings and looks. |
| `GROWTH_PRESETS`, `GROWTH_TREES`, `FARM_PRESETS`, `RURAL` | `src/towns/types.ts` | Presets and the default buildings. |
| `Towns.create`, `change`, `remove`, `get`, `near`, `status`, `update` | `src/towns/index.ts` | `update` once a frame. |
| `townSection(towns)` | `src/towns/section.ts` | The world file section. |

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 200 | ms | rest after which a town is made | `src/towns/index.ts` |
| 8 | m | grid cell | `src/towns/paths.ts` |
| 60 | m | longest crossing of water | `src/towns/paths.ts` |
| 400,000 | cells | largest area around an outline | `src/towns/growth.ts` |
| 8, 0.7 | m | least distance from water, and height above it | `src/towns/growth.ts` |
| 2.5 | m | most fall under a building | `src/towns/growth.ts` |
| 25 | m | a house further from a road gets a track | `src/towns/growth.ts` |
| 124 | plots | most in a town | `src/towns/plots.ts` |
| 0.25 | rise per metre | steepest ground farmed | `src/towns/plots.ts` |
| 6000 | m | building reach | `src/towns/buildings.ts` |
| 5000, 1200 | m | hedge and fence reach | `src/towns/borders.ts` |
| 1 | ms | standing per frame, for buildings and again for borders | `src/towns/buildings.ts`, `borders.ts` |
| 128 | plots | most in a terrain tile | `src/vector/shape.ts` |

## Cost

The layout runs in a worker. Standing buildings and borders on the ground is limited to the time budgets above, and their meshes are sent to the GPU once when a town changes. Draw time on the GPU is not measured.

## Limits

- Nothing collides with buildings, fences or hedges.
- Two layouts, for villages and farmland, not cities.
- Only on Terra.
- No interiors, lit windows, smoke, people or traffic.
- Buildings, plots and borders cannot be placed or changed one by one.
- A small change can rearrange much of a village.
