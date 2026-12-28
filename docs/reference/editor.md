# Editor

The editor changes the planet in the 3D view: rivers, lakes, islands, roads, towns and paint. Picking and drawing of features is in `src/editor/`, the panel and undo in `src/studio/`.

![The editor panel at the right of the view, with feature lines and points on the ground](../images/editor-overview.webp)

*Edit mode with the Features tab open.*

## What it does

### Edit mode

`V` or the **Edit world (V)** button turns edit mode on and off. In edit mode, dragging with the left button turns the view unless the press takes hold of something: a point or feature line with **Select**, or the ground with a paint brush. Over a brush, hold `Space` while dragging to turn. A click without a drag places or deselects. Dragging with the right button also turns the view. Movement keys and the wheel work as usual; see [Navigation](navigation.md). `H` hides the interface; feature lines and points are then neither drawn nor pickable.

The panel is titled **World editor**. Its footer has **Undo**, **Redo** and **Own window** (moves the panel to a separate window; **Dock** brings it back). The arrow keys, `Home` and `End` move between tabs when a tab button has focus. The browser remembers the last tab.

| Tab | Canvas tool | Reference |
|---|---|---|
| Features | rivers, lakes, islands | this page |
| Roads | roads | [Roads](roads.md) |
| Structures | outlines of villages, farmland and old towns | [Towns](towns.md) |
| Terrain | height and temperature brush | [Painting](painting.md) |
| Biomes | biome and plant density brush | [Painting](painting.md) |
| Sky, Air, World, Settings | none | [Weather](weather.md), [Sky and atmosphere](sky-and-atmosphere.md), [World files](world-files.md), [Interface](interface.md) |

### Keys and mouse

| Input | Where | Action |
|---|---|---|
| `V` | everywhere | Edit mode on or off. |
| `Esc` | Features, Roads, Structures | With a draft or a drawing tool: back to Select. Otherwise: clear the selection. |
| `R`, `L`, `I` | Features | River, Lake, Island tool. |
| `T` | Roads | Road tool. |
| `T` | Structures | Town tool. |
| `[`, `]` | Terrain, Biomes | Brush radius smaller or larger. |
| `Enter` | while drawing | Finish. |
| `Delete`, `Backspace` | while drawing | Remove the last point. |
| `Delete`, `Backspace` | Select | Remove the selected point, or the feature if no point is selected. |
| `Shift+Delete`, `Shift+Backspace` | Select | Remove the whole feature. |
| `Ctrl+Z`, `⌘Z` | panel visible | Undo. |
| `Shift+Ctrl+Z`, `Shift+⌘Z`, `Ctrl+Y`, `⌘Y` | panel visible | Redo. |
| Left click | Select | Select a feature or point; click empty ground to clear. |
| Left drag on a point | Select | Move it. |
| `Alt` while dragging a handle | Select | Move this handle alone, breaking the smooth joint. |
| Double-click on a line | Select | Add a point there without changing the shape. |
| Double-click | drawing | Finish. |
| Left drag on empty ground, or with `Space` | edit mode | Turn the view. |
| Right drag | edit mode | Turn the view. |

While a text or number field has focus, keys type into it; `Enter` or `Esc` leaves the field.

### Features tab

| Tool | Draws | Points needed | Fields |
|---|---|---|---|
| Select | nothing | - | those of the selected feature |
| River | a river from upstream to downstream | 2 | Width, Bank width |
| Lake | a closed outline of water | 3 | Bank width |
| Island | a closed outline of land | 3 | Height |

| Field | Range | Default | Meaning |
|---|---|---|---|
| Width | 1 to 2000 m | 30 (river) | Water width. |
| Bank width | 0 to 1000 m | 20 river, 30 lake | Ground graded down to the water on each side. |
| Height | 0 to 3000 m | 2 | How high an island rises above the water around it. An island's underwater side is set from its height. |

The tab also shows **Flow** in m³/s for a selected river, and **Delete point** and **Delete feature** buttons. Generated rivers and lakes can be selected and edited like hand-made ones. See [Rivers and lakes](rivers-and-lakes.md) for how water levels and flow are found.

### Drawing

![A river spline with its nodes, handles and lake outline](../images/editor-spline.webp)

*Squares are end nodes, discs are joints and handles.*

- Each click places a point on the ground or the sea surface. The curve passes through the points.
- For rivers, clicking within 10 px of an end node of a river attaches to it; if it is not the first point, this finishes the river.
- For lakes, islands and towns, clicking within 10 px of the first point (with at least 3 points placed) closes the outline.
- A click within 1 m of the previous point is ignored.
- A preview line follows the pointer.
- After finishing, the tool returns to Select and the new feature is selected.

![A selected lake outline with its points and handles](../images/editor-lake.webp)

*A lake is a closed outline.*

### Selecting and dragging

- Points are picked within 10 px, lines within 8 px. Points win over lines.
- A drag starts after 3 px. The point moves by the same ground offset as the pointer.
- Dragging an end node moves every curve that meets there.
- Dragging a joint moves its handles with it.
- Dragging a handle keeps the opposite handle in line if the joint was smooth (within about 6° of straight), including across curves at a node. `Alt` turns this off.
- A whole drag is one undo step. Releasing a road drag joins it to roads it now meets.
- While dragging, roads are rebuilt in a faster, slightly less exact form, and guardrails follow after 200 ms of rest.

### Deleting points

| Selected | Result |
|---|---|
| Inner joint | The two pieces merge. |
| End of a curve with several pieces | That end piece is removed. |
| End that is a junction | Nothing. Delete the feature instead. |
| End of a single-piece curve | The curve is removed. |
| Point of an outline with more than two pieces | The two pieces merge. |
| Point of an outline with two pieces | The area is removed. |
| Handle | Acts on its joint. |

### Handles and marks

![Handles on a road, one shown as a hollow ring at the edge of the screen](../images/road-handles.webp)

*A handle that lies off screen is shown as a ring where its arm leaves the view.*

| Mark | Size (radius) | Meaning |
|---|---|---|
| Blue square | 6 px | End node. |
| Blue disc | 5.5 px | Joint between two pieces. |
| Green disc with a white arm | 4.5 px | Handle. |
| Green ring | 7 px | Handle beyond the screen or behind the camera. |

- Selected marks are white, hovered yellow, both 2 px larger.
- Marks and lines are full size from 400 m away and shrink smoothly to half size at 5 m. The area that takes a click does not shrink.
- A ring sits 16 px inside the edge of the view, or of the docked panel, which counts as an edge. It appears only while its joint is in view. Dragging it moves the handle by as much as you drag the ring.
- A handle closer than 10 px to its joint on screen is hidden.
- Line colours: river blue, road orange, lake pale blue, island sand, town pink. Lines are 1.5 px, 2.5 px when selected or hovered.
- What the terrain hides is drawn at 35% opacity.

### What is shown

Features within 1.5 km plus three times the height above ground are loaded into the editor, at most 400 km. A feature smaller than 8 px on screen shows no line, and smaller than 40 px no points. Joints and handles of features that are not selected or hovered show only when their pieces are at least 60 px long. River stretches and lakes that lie under the land are hidden unless selected. The Roads tab shows only roads and the Structures tab only town outlines; the Features tab shows rivers, lakes and islands.

### Undo

One history covers features, roads, towns, painting, sky and air settings. Undo first ends a gesture that is under way. Importing a world or starting a new one clears the history. Steps that hold paint data are dropped, oldest first, past 256 MiB. The history is not saved.

## How it works

1. A pointer position becomes a ray. `pickGround` (`src/editor/pick.ts`) marches it against the CPU height field, sea included, then bisects the hit.
2. Splines (`src/editor/spline.ts`) are flat lists: joint, handle, handle, joint. A new curve is a Catmull-Rom spline through its clicks, converted to Bézier pieces. A point is added with a de Casteljau split.
3. `src/editor/index.ts` picks, edits and lays out the marks. Drags pick against the terrain without features, so a river bed cut by the drag does not move its own point.
4. Each change calls `VectorFeatures` (`src/vector/types.ts`), which recomputes profiles, terrain tiles and CPU heights. A drag step is applied in one `batch`.
5. `src/editor/history.ts` stores before and after values of each step. A feature that is removed and added again gets a new id, which the history follows.
6. `src/editor/overlay.ts` and `overlay.wgsl` draw capsules, discs, squares and rings over the finished image, comparing with the scene depth.

## Interfaces

| Name | File | Notes |
|---|---|---|
| `CanvasTool`, `Tab`, `Edit`, `EditHistory`, `ToolPointer` | `src/studio/types.ts` | A tab and its tool. Pointer positions are CSS pixels. |
| `Studio.add(tab, tool?)` | `src/studio/index.ts` | Adds a tab. |
| `Editor.toolFor(roads)` | `src/editor/index.ts` | The editor as the tool of the Roads or Features tab. |
| `pickGround(field, origin, ray)` | `src/editor/pick.ts` | Unit direction of the hit, or null. |

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 10, 8, 3 | CSS px | point grab, line grab, drag start | `src/editor/index.ts` |
| 350, 6 | ms, px | double-click time and distance | `src/editor/index.ts` |
| 1.5, 3, 400 | km, -, km | reach: base, per metre of height, limit | `src/editor/index.ts` |
| 5, 400, 0.5 | m, m, share | distances and least scale of marks | `src/editor/index.ts` |
| 16 | px | margin for off-screen handle rings | `src/editor/index.ts` |
| 600 | steps | ray march limit | `src/editor/pick.ts` |
| 256 | MiB | undo memory limit | `src/studio/history.ts` |

## Cost

Not measured. A still pointer over unchanged ground rebuilds nothing during a drag.

## Limits

- One selection at a time. No box select, copy, paste or snapping to angles or a grid.
- Coordinates cannot be typed. Features are placed with the pointer.
- There is no touch-specific gesture for right drag.
- Keys held down do not repeat in tools.
