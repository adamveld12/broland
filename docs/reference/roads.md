# Roads

Roads are hand-drawn splines with a cross-section. They shape the terrain under them, join into junctions and carry paint and guardrails. The code is in `src/roads/`, with profiles and terrain shaping in `src/vector/`.

![A two-lane road with painted lines crossing open country](../images/road-surface.webp)

*A two-lane road. Cuts and fills follow from the road's height profile.*

To draw one, see [Draw roads and rivers](../how-to/draw-roads-and-rivers.md). For picking and dragging points, see [Editor](editor.md). Roads between [cities](cities.md#roads-roadsts) are generated with the rivers and use the same network, surface and bridges; only those drawn by hand can be picked and changed.

## What it does

### Drawing and editing

Open edit mode with `V` and choose the **Roads** tab.

| Tool | Key | Action |
|---|---|---|
| Select | `Esc` | Pick a road, drag its points and handles, double-click a road to add a point. |
| Road | `T` | Click to place points. `Enter` or a double-click finishes. `Backspace` removes the last point. `Esc` cancels. |

- A road needs at least two points. The curve passes through every point you place.
- Clicking within 10 px of the end node of a road attaches the new road there. If it is not the first point, this also finishes the road.
- A click within 1 m of the previous point is ignored.
- Where a new road continues exactly one other road at a node, its first handle is set in line with that road, so the joint is smooth.
- After a road is finished, the tool returns to Select.
- **Delete point** and `Delete` or `Backspace` remove the selected point. **Delete road** and `Shift+Delete` remove the whole road section.

### The panel

The heading above the fields reads **New road** or **Selected road**. With a road selected, a change applies to that road. Otherwise it applies to roads drawn from then on.

| Field | Values | Meaning |
|---|---|---|
| Preset | Custom or a preset below | Sets all profile fields at once. Shows Custom when the fields match no preset; the guardrail choice is not compared. |
| Surface | Dirt, Gravel, Asphalt, Concrete, Cobbles | Pavement. |
| Lanes forward | 0 to 4 | Lanes running from the road's start to its end. |
| Lanes back | 0 to 4 | Lanes running the other way. A road keeps at least one lane. |
| Lane width | 2 to 20 m, step 0.25 | |
| Shoulder | 0 to 20 m, step 0.25 | Width of each shoulder. |
| Shoulder surface | as Surface | |
| Median | 0 to 20 m, step 0.25 | Strip between the two directions. Grass from 1.5 m, otherwise road surface. |
| Centre line, Lane line, Edge line | None, Solid, Dashed, Double | Pattern. |
| Centre colour, Lane colour, Edge colour | White, Yellow | |
| Centre line width, Lane line width, Edge line width | 0.05 to 1 m, step 0.01 | |
| Drive on the | Right, Left | Side traffic keeps to. |
| Guardrails | None, At drops, Both sides | See [Guardrails](#guardrails). |
| Bridges | Automatic, Always, Never | See [Bridges](#bridges). |
| Bank width | 0 to 1000 m, step 1 | Least width of the graded roadside on each side. Shown for a selected road or with the Road tool. |

The default bank width is the larger of 6 m and a quarter of the road width. A road whose bank was never changed keeps following that rule when its profile changes.

### Presets

| Preset | Surface | Lanes (forward + back) × width | Shoulder | Median | Lines | Total width | Guardrails |
|---|---|---|---|---|---|---|---|
| Track | dirt | (1 + 0) × 3 m | 0 | 0 | none | 3 m | None |
| Gravel road | gravel | (1 + 1) × 2.75 m | 0 | 0 | none | 5.5 m | None |
| Two-lane (default) | asphalt | (1 + 1) × 3.5 m | 0 | 0 | dashed yellow centre, solid white edges | 7 m | At drops |
| Two-lane with shoulders | asphalt | (1 + 1) × 3.5 m | 1.5 m gravel | 0 | as Two-lane | 10 m | At drops |
| Four-lane with median | asphalt | (2 + 2) × 3.5 m | 0.5 m asphalt | 3 m | solid yellow centre, dashed white lanes, solid white edges | 18 m | At drops |
| Motorway | concrete | (3 + 3) × 3.75 m | 2.5 m asphalt | 4 m | solid yellow 0.2 m centre, dashed white 0.15 m lanes, solid white 0.2 m edges | 31.5 m | At drops |
| Cobbled street | cobbles | (1 + 1) × 2.75 m | 0 | 0 | none | 5.5 m | None |
| Cobbled lane | cobbles | (1 + 0) × 3.5 m | 0 | 0 | none | 3.5 m | None |

The total width is `(forward + backward) × lane width + 2 × shoulder + median`.

### Junctions, forks and tapers

Roads join when you finish drawing them and when you release a drag. Changing a width or profile does not join them again.

![A junction with rounded corners and stop lines on the side road](../images/road-junction.webp)

*A junction. The straighter, larger pair of arms is the through road.*

| Situation | Result |
|---|---|
| A road ends within half the sum of both widths of another road | The other road is split there and both share a node. |
| Two roads cross | Both are split at the crossing and share a node. |
| A road crosses itself | It is split between the two passes, which then cross as two roads. |
| Two ends almost touch | The two nodes are merged. |
| A new section only doubles another road between the same two nodes | It is removed. |
| Two arms meet at more than 150° | No junction surface. The wider road tapers into the narrower cross-section over 12 to 90 m, at most 60% of its length. |
| Two arms meet at 150° or less | A junction surface, without stop lines. |
| Three arms, two of them less than 25° apart | A fork: the arms overlap, the shared edge becomes a short-dashed merge line, and a painted wedge with chevrons fills the gap. |
| Three or more arms otherwise | A junction surface with rounded corners (6 m radius). Arms outside the through road get a stop line if paved with asphalt or concrete. |

The through road of a junction is the pair of arms with the most lanes and width, the straighter pair deciding close cases. After joining, a road is several sections. Each section is selected, restyled and deleted on its own. Deleting one arm does not merge the others back.

### Terrain under a road

- The road's height follows the land, smoothed 30 m to each side.
- Paved roads (asphalt, concrete, cobbles) climb at most 10%, loose ones (dirt, gravel) 15%, and the streets of an old town 18%. Where that would need a cut or fill over 20 m, the limit is raised by 1.3× until it does not (at most 12 times).
- Where a road meets a river or lake it fords it, level, 0.2 m above the water.
- The sides of cuts and fills reach out 2.5 m per metre of height difference, at least 6 m and at most 60 m, and never less than the bank width.
- Arms of a junction share one height, and where three or more meet, each runs level from the node to where the paved corners end. A road too short for that and its climb stays level for less.
- The reach of a road's sides changes by at most 0.25 m per metre along it.
- Painting under a road re-solves its profile once the paint rests.

### Surface and weather

Each surface has its own grain; cobbles are rows of rounded setts. Lanes show two wheel tracks. Concrete has joints every 4.5 m. Dashes are 3 m every 9 m. Loose surfaces have ragged edges. Rain darkens the road, makes it glossy and leaves puddles on flat parts within 60 m of the camera. Snow covers it. See [Rain and snow](rain-and-snow.md).

Nothing grows on a road. Grass comes to 0.3 m from the pavement; trees and shrubs keep their crown plus 0.5 m away.

### Bridges

![A concrete bridge over a river, seen from the bank](../images/road-bridge.webp)

*A bridge needs no drawing of its own: the road was drawn across the river.*

| Setting | What it does |
|---|---|
| Automatic | A deck over rivers 8 m wide or more, over 8 m or more of lake or sea, and over dips where a deck costs less than an embankment. Smaller streams are forded. The default. |
| Always | The whole road is a deck, except near junctions. |
| Never | The road follows the ground and fords water. |

- The underside stays above the water by a tenth of the river's width, from 2 to 5 m, and by 3 m over lakes and the sea. The road climbs to it, so leave room on the banks.
- Decks always have guardrails. Supports stand about 30 m apart, and up to 45 m to keep a channel clear.
- The ground, the water and the plants beneath stay as they are, except trees, which are kept from under decks lower than 30 m.
- No deck comes within 15 m of a junction of three or more roads.
- Decks are drawn up to 8 km away, fading from 4 km. They cast shadows on the ground and water near the camera.
- Roads in a world saved before there were bridges are set to Never, so that they stay as they were. Select one and choose Automatic.

The choice of ground or deck follows Galin, Peytavie, Maréchal and Guérin 2010, *Procedural generation of roads*. The code is in `src/vector/bridge.ts` (where, and how high) and `src/roads/bridge.ts` (what is drawn).

### Guardrails

A guardrail is a galvanised W-beam on posts, outside the shoulder.

![A guardrail along a road above a slope](../images/road-guardrails.webp)

*Guardrails set to At drops stand only where the ground falls away or water lies below.*

The default is At drops for the asphalt and concrete presets and None for Track, Gravel road and the cobbled ones. A saved road without the field has no rails.

| Setting | Where rails stand |
|---|---|
| None | Nowhere. |
| At drops | Where, beside the rail, the ground is more than 0.8 m below the pavement at 1.5 m out, 1.4 m at 4 m, 2.2 m at 8 m or 4 m at 14 m; or water is within that reach and less than 6 m below the road. |
| Both sides | Everywhere the rule below allows. |

- Gaps of up to 24 m are closed and pieces shorter than 20 m are removed.
- No rail stands on another road, or within 3 m before a junction's mouth, or between two roads that run side by side (less than 5 m from the rail, heights less than 1.5 m apart). Pieces shorter than 8 m left by this are removed.
- Posts are at most 2 m apart. Each end turns down into the ground over 4 m.
- Rails show up to 500 m and fade from 350 m.
- Rails are visual only. Nothing collides with them.

### Seen from far away

The road mesh fades out between `d` and `2d`, where `d` is 120 times the road width, limited to 500 to 2500 m. Above 5000 m over the ground no road mesh is drawn. Beyond the mesh, the terrain tiles carry the road as shape and colour, then as colour only, then not at all.

## How it works

1. **Network** (`src/vector/network.ts`): each road is a cubic Bézier spline between two nodes, refined to a polyline. `grade` builds the height profile: smoothed ground, then the average of a cut envelope and a fill envelope at the allowed gradient, then fords and node levels. `bank` measures the side width at every fourth point.
2. **Joining** (`src/roads/join.ts`, `joinRoads`): finds crossings and near ends on the sampled splines and splits or merges curves, at most 64 changes per call.
3. **Terrain shaping** (`src/vector/shape.ts`, `shapeHeight`; `src/planet/features.wgsl`): roads are blended after rivers and lakes, so a road lies on top of water. Each segment weighs `b / (1.01 − b)`, with `b` falling from 1 at the road edge to 0 at the outer side. Over water the sides end 2 m past the road, so they do not dam it. On the finest tiles the result passes a 3×3 Gaussian filter, after section 5.2 of Bruneton and Neyret 2008, "Real-time rendering and editing of vector-based terrains".
4. **Layout** (`src/roads/plan.ts`): each curve becomes a path with steps of at most 3 m and 0.04 rad. `planNode` decides taper, fork or junction.
5. **Meshes** (`src/roads/mesh.ts`): ribbons in chunks of 64 cross-lines, with more lines where the ground bends by over 3 cm; junction surfaces and gores. Vertices stand 2 cm above the ground.
6. **Rails** (`src/roads/rails.ts`): every second post station is tested for drops and water; meshes hold beam, posts, contact darkening and sun shadow.
7. **Drawing** (`src/roads/index.ts`, `src/roads/roads.wgsl`): meshes are built over several frames, nearest first. Paint is box filtered over the pixel, so thin lines fade to their average. Rails are drawn after all roads.

While a road is being edited, its ribbons and junction surfaces are built with a faster height estimate that is within about a centimetre, and rails where the road has moved are removed. Exact meshes and rails follow once nothing has changed for 200 ms.

## Interfaces

| Name | File | Notes |
|---|---|---|
| `RoadProfile`, `Surface`, `Paint`, `Pattern`, `Rails`, `PRESETS`, `totalWidth` | `src/roads/profile.ts` | Lengths in metres. `rails`: `"none"`, `"auto"` (At drops), `"both"`; missing means none. |
| `joinRoads(features, curves)` | `src/roads/join.ts` | Call after adding or moving roads. Returns the steps it took; split roads get new ids. |
| `VectorFeatures.addCurve`, `updateCurve`, `moveNode`, `remove`, `batch` | `src/vector/types.ts` | Road curves have `kind: "road"`, a `profile`, `width` and `footprintWidth` (width plus two banks). `batch` applies several changes as one. |
| `Vectors.edges(dir)` | `src/vector/index.ts` | Metres to the nearest water and roadway, negative inside. |
| `Sample.surface.kind` | [Simulator API](simulator-api.md) | `"road"` for a wheel or foot on a road. |

Road profiles are saved with each curve. See [World files](world-files.md).

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 0.1 / 0.15 | rise per metre | paved / loose gradient limit | `src/vector/network.ts` |
| 20 | m | cut or fill at which the gradient limit gives way | `src/vector/network.ts` |
| 30 | m | ground smoothing to each side | `src/vector/network.ts` |
| 0.2 | m | ford height above water | `src/vector/network.ts` |
| 2.5, 6, 60 | -, m, m | side run per metre, least and most side width | `src/vector/network.ts` |
| 25, 6, 3 | °, m, m | fork angle, corner radius, gore end separation | `src/roads/plan.ts` |
| 3, 0.04 | m, rad | path step and turn | `src/roads/plan.ts` |
| 2, 4 | ms | mesh building per frame, at rest and while editing | `src/roads/index.ts` |
| 200 | ms | rest after which exact meshes and rails are built | `src/roads/index.ts` |
| 1024 | meshes | most road meshes kept | `src/roads/index.ts` |
| 2500 | m | longest fade distance | `src/roads/index.ts` |
| 2, 0.55, 0.6 | m | post spacing, offset from pavement, beam centre height | `src/roads/rails.ts` |
| 500 | m | rail reach | `src/roads/rails.ts` |

## Cost

Mesh building is limited to the time budgets above. Draw time on the GPU is not measured.

## Limits

- There are no tunnels or overpasses. Roads that cross always form a junction, on the ground.
- Beside an abutment the approach's embankment can end in a steep face.
- Close to a junction the climb to a bridge can be as steep as the road allows.
- No roundabouts, traffic signs, signals, crossings, parking or kerbs.
- Stop lines cannot be set by hand, and there are no turn arrows.
- Guardrails have no collision and are not placed by hand.
- A very steep hill makes a road climb harder than its limit.
