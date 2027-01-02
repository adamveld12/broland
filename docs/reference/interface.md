# Interface

Everything on screen besides the planet: the readout, debug HUD, markers, time and place controls, and the World editor panel. The code is in `src/shell/`, `src/studio/` and the tab files of `src/editor/`, `src/roads/` and `src/paint/`; the page is `public/index.html`.

For how it is styled and built, see [Design system](design-system.md).

## What it does

### Loading screen

It is part of `public/index.html`: title, subtitle, percentage and bar. It stays until terrain, plants, rivers, roads, vector features, clouds and relief have all been complete for 10 frames in a row, or after 30 s of loading, then fades over 1 s (at once with reduced motion). Keys do nothing while it is up. An uncaught error removes it.

### Cards on the view

| Card | Place | Content |
|---|---|---|
| BROLAND | top left | A folding card: **Help (/)** and **Edit world (V)** on one row, under them **Pause**, **1×**, **60×**, **600×**, **3600×**, then the **Go to** places menu and the flight data. Its title folds it away |
| Debug | top right | The debug HUD, hidden until the backquote key |
| Video settings | middle | The [Settings](#settings), hidden until the backslash key |
| Help | bottom centre | Key summary; open at every start. **/**, **Help (/)** or **Got it** closes it |

A small round crosshair marks the centre; it is hidden in edit mode. H hides everything except a failure message.

### A page that is only a game

A page whose `<body>` has the attribute `data-game` has no world editor and no tools for travelling:

- No **Edit world (V)** button; V and the other editor keys do nothing, and `broland.editing` stays false.
- Of the time controls only **Pause**; P, [ and ] do nothing.
- No places menu, **Travel** menu, **Orbit** or **Land**; O does nothing, and the marks of other bodies cannot be clicked.
- No **Help** button or card; / does nothing. The flight data is not shown.

H, N, the backquote key and the [video settings](#video-settings-backslash) work as usual. The game can open those itself with `broland.settings` ([Simulator API](simulator-api.md#world-and-editor)).

### Flight data

Updated every 100 ms (`Hud` in `src/shell/hud.ts`).

| Row | Shows | When |
|---|---|---|
| Speed / Ground speed / Speed vs planet / Speed vs sun | m/s, km/h or km/s, followed by "Shift" while it is held ([Navigation](navigation.md#flying)); the label follows the coordinate frame | always |
| Coordinates | Surface, Planet or Star system | always |
| Position / Lat, long / From centre / From sun | degrees to four decimals; distance from the planet's centre; AU | always |
| Altitude | above sea level, or without a sea above the body's smooth shape | inside the planet's sphere of influence |
| Above ground | above ground or water | below 10 km |
| Time of day | local solar time | below 50 km |
| Temperature | °C | below 50 km, where there is air |
| Humidity | relative, % | same |
| Pressure | hPa at sea level | same |
| Precipitation | None, or Rain, Sleet or Snow with mm/h | same |
| Wind | m/s and the compass point it comes from, or Calm | below 50 km, where there is air |
| Waves | significant height in m and peak period in s | below 1 km over the sea |
| Distance to cursor | to what is under the mouse (the crosshair when the mouse is captured), the sun included; N/A for sky | always |
| Mode | Flying, Walking or Swimming | always |
| Time speed | the multiplier, or Paused | always |

### Video settings (backslash)

The backslash key, `\`, shows and hides the [Settings](#settings) over the view (`src/shell/video-screen.ts`), on every world and in every game and example. **Close** and Esc close it, and H closes it with the rest of the interface. While it shows, key presses work its controls and nothing else; the mouse still reaches the view beside it and the debug HUD. The [flight lab](../../examples/flight-lab/README.md), which runs without the engine, has the UI scale only.

### Debug HUD (backquote)

The key under Esc, marked backquote and tilde, shows and hides it (`src/shell/debug.ts`). It is there on every world and in every game and example, over whatever the page shows; H does not hide it. The key does nothing while text is being typed.

![The debug HUD: frame times and counts on the left, time per stage on the right](../images/interface-debug.webp)

*The debug HUD.*

| Row | Meaning |
|---|---|
| FPS | Mean over the last 300 frame intervals; gaps of 1 s or more are ignored |
| 1% low | Frame rate over the slowest 1% of those |
| Frame | Mean interval between frames |
| CPU | Smoothed time the frame's JavaScript takes, up to the HUD update |
| GPU | The whole of the last timed frame; `n/a` without timestamp queries |
| Render scale | Width of the scene as a share of the canvas's; above 100 % with super resolution |
| GPU memory | All buffers and textures of the world, MiB; see [Measure performance](../how-to/measure-performance.md) |
| Heap memory | JavaScript heap; `n/a` where the browser does not report it |
| Tiles cached | Terrain tiles held, of the slots there are |
| Tiles pending | Terrain tiles wanted and not yet made |
| Tiles drawn, By level | Terrain tiles drawn, and how many of each level of the quadtree |
| Trees drawn | Trees the GPU chose to draw, from meshes and from baked views; one changing between two is counted twice. Shadows are not counted |

**Orbits and spheres** draws each body's equator, poles, sphere of influence and orbit ([The frame](frame.md)).

Under it, **Wireframe** switches draw a kind of thing as the edges of its triangles, each kind in a colour of its own (`src/wireframe.ts`). They stay on when the HUD is shut. Shadows are cast as ever.

| Switch | Shows as lines |
|---|---|
| Terrain | The ground's tiles, and a moon's or Mars's rocks |
| Trees and plants | Meshes near by, and the quads of the far ones, of which only a zigzag of each shows |
| Roads and rivers | Roads with their bridges, and rivers |
| Ocean and lakes | The sea and the lakes |
| Towns | Buildings, those of cities too, and borders of plots |

On a world with rivers, further rows count them:

| Row | Meaning |
|---|---|
| Rivers drawn | Rivers and lakes in view, of those that have a mesh |
| River draw calls | Of the last frame, depth and colour |
| Built this second | Meshes finished in the last second |
| Re-ranks a minute | Choices of which water gets a mesh, in the last minute or since the HUD was opened |
| Basin queries a minute | Queries of the river network, same period |
| Build overrun max | The most that mesh building ran past its 4 ms share of a frame, same period |
| Flow rebuilds a minute | New velocity fields for the sprites, same period |

The table gives each stage of the frame its CPU and GPU time in milliseconds ([The frame](frame.md#timing)): the current one, smoothed, and the mean (`avg`) and largest (`max`) of the last 10 s. The rows are every stage in frame order and stay put; one that has not run shows `n/a`, and one with no pass of its own shows `–` for the GPU. A click on a number column's head sorts by its 10 s values, largest first, again once a second; a click on **Stage** goes back to frame order.

**Split passes**, off when the page loads and of no effect while the HUD is shut, gives each draw marked `·` a pass of its own, so that the GPU times it: terrain, roads, rocks, rivers, cities, plants, buildings, a game's things, and the balls, meteors, spray and rain over the sky. Storing and loading the picture between passes costs time, so the timings, the whole frame's too, are not those of the frame as it is normally drawn.

A page without the engine, as the flight lab is, shows the frame times and `n/a` for the rest.

### Markers (N)

Off at start. Each has a ring, a label and a distance; off screen it becomes an arrow at the window edge, and labels stack so they do not overlap (`src/shell/markers.ts`).

| Marker | Shown |
|---|---|
| Sun | while its disc is at most 60 px wide |
| Planet | above 2,000 km or outside the sphere of influence, while its disc is at most 300 px |
| Start | inside the sphere of influence, 30 m or more away; dimmed when the planet is in the way |

### Other worlds

More than 100 km above the nearest body, or half its radius if that is less, each other body has a mark with its name and its distance to the surface; off screen it becomes an arrow at the window edge, and behind the ground or another body it is fainter. Clicking a mark flies there (with the mouse captured, press Esc first). H hides the marks with the rest; N does not affect them (`src/shell/travel.ts`).

### Travel

Under the flight data's time buttons (`src/shell/travel.ts`, `src/nav/travel.ts`).

| Control | Effect |
|---|---|
| Travel list, or a mark | The camera flies there by itself in 25 s: it turns to the body, climbs clear of the ground, and arrives one radius above its sunlit side, where it holds an orbit |
| Orbit (O) | Circles the nearest body at the speed of a circular orbit for that height, times the time speed; the mouse looks about. From 1 km above the highest ground to 10 radii |
| Land | In orbit of the world shown, comes down in 25 s to walk on dry, sunlit ground. Disabled over any other body |

A movement key (W A S D, Q, E, Space, C), F, 1, 2 or 3 ends any of the three at once, leaving the camera flying; dragging or moving the captured mouse also ends a flight or a landing.

### Time buttons

**Pause** (P) stops the planet's clock; [ and ] step through 1×, 60×, 600× and 3600×. Choosing a speed also resumes. The speed scales the sun, the orbit and the weather. Waves run on real time and stop only when paused.

### Go to

![The Go to card with its closed list of places](../images/interface-places.webp)

*The places menu.*

| Choice | Effect |
|---|---|
| Start | Stand at the start point |
| Temperate forest, Rainforest, Savanna, Shrubland, Steppe, Desert, Wetland, Boreal forest, Tundra, Mountains | Stand at a fixed place of that kind |
| City | Stand on a street of a [city](cities.md), looking to its towers, in the afternoon if it is dark there |
| City lights | Fly 450 km up at 23:00 and look down on the lights of a coast |
| City glow | Fly 700 m up at 22:00 beside one of the largest cities and look to the light it throws into the air |
| Aurora | Stand 40 m up at 23:00 near the [oval](auroras.md) of the pole that has winter, where the sky is clearest, on the next night with a strong one |
| Aurora from orbit | The same from 400 km up |
| Milky Way | Fly 13 km up where its brightest part rises from the horizon, on the next night of the year when it does |
| Storm at sea | Ride the waves near a deep low, about 3 m above them |
| Rain | Stand where it rains on land |
| Thunderstorm | Fly 15 km from the tower with the most flashes, looking at it |
| Solar eclipse | Set the clock to a total one, at 47,243,160 s, and look up at it from the sea |
| Lunar eclipse | Set the clock to a total one, at 173,662,200 s, and look up at the copper Moon |

These are Terra's. Mars has the canyon's rim and floor, the summit and cliff of Olympus Mons, a dune field, the north cap and its edge, the south cap at its midsummer, the Hellas basin and the northern plains. Phobos has the rim and the floor of Stickney, Deimos the edge of its southern hollow; both set the clock, so that they are lit. Luna has only the start.

While a simulator holds the camera (`sim.look`, see [Simulator API](simulator-api.md#camera)), choosing a place does not move it. The flights set the time to 15:00 if it is dark there. When there is no such weather, a line under the menu says so. The menu returns to "Choose a place" after each choice. The lists are in `src/shell/places.ts`.

## World editor

V or **Edit world (V)** opens it, in the design system's pop-out tray at the right. The tray is not modal, so the view beside it still takes the mouse; **×** closes it and leaves edit mode. In edit mode the mouse is not captured: the left button works the tool of the tab showing or, where the tool takes no hold, turns the view; the right button always turns it.

The panel has eight tabs in lines of three, three and two (Features, Roads, Terrain; Biomes, Sky, Air; World, Settings), the tab's content and a footer with **Undo**, **Redo** and **Own window** / **Dock**. The last tab used is remembered in this browser. **Own window** moves the panel into a popup; if the browser blocks it, a message says so. With the panel in its own window and edit mode off, the footer says "Edit mode is off; press V."

Undo history is shared by all tabs, except the World and Settings tabs, which record nothing. It drops the oldest steps once they hold more than 256 MiB. Loading another world clears it.

### Features

Draws rivers, lakes and islands. See [Editor](editor.md).

| Row | Range | Shown |
|---|---|---|
| Tool: Select, River, Lake, Island | Esc, R, L, I | always |
| Heading: Nothing selected, New …, River, Lake, Island | | always |
| Width | 1 to 2000 m, new river 30 | new or selected river |
| Bank width | 0 to 1000 m, new river 20, new lake 30 | new or selected river or lake |
| Height | 0 to 3000 m, new island 2 | new or selected island |
| Flow | m³/s, read only | selected river |
| Delete point | | enabled with a point selected |
| Delete feature | | enabled with a feature selected |
| Hint | key help for the tool | always |

### Roads

See [Roads](roads.md).

| Row | Values | Shown |
|---|---|---|
| Tool: Select, Road | Esc, T | always |
| Heading: New road, Selected road | | always |
| Preset | Custom, Track, Gravel road, Two-lane, Two-lane with shoulders, Four-lane with median, Motorway, Cobbled street, Cobbled lane | always |
| Surface, Shoulder surface | Dirt, Gravel, Asphalt, Concrete, Cobbles | always |
| Lanes forward, Lanes back | 0 to 4; a road keeps at least one lane | always |
| Lane width | 2 to 20 m | always |
| Shoulder, Median | 0 to 20 m | always |
| Centre, Lane and Edge line | None, Solid, Dashed, Double | always |
| Centre, Lane and Edge colour | White, Yellow | always |
| Centre, Lane and Edge line width | 0.05 to 1 m | always |
| Drive on the | Right, Left | always |
| Bank width | 0 to 1000 m | Road tool, or a selected road |
| Delete point, Delete road | | enabled with a selection |
| Hint | | always |

### Terrain

A brush on the ground. See [Painting](painting.md).

| Row | Range and default | Shown |
|---|---|---|
| Brush | Raise (default), Lower, Smooth, Flatten, Mountain, Warmer, Colder | always |
| Radius ([ ]) | 2 m to 200 km, logarithmic; 100 m, mountain 4 km | always |
| Soft edge | 0 to 100%, 60% | always |
| Strength | 5 to 100%; 50%, flatten 100% | not for Mountain |
| Flatten to | Stroke start (default), This height | Flatten |
| Height | −5000 to 8000 m, 100 | Flatten |
| Peak height | 10 to 6000 m, 1500 | Mountain |
| New shape, Shape number | | Mountain |
| Hint | | always |
| Error | why the last stamp did nothing | when it happens |

### Biomes

| Row | Range and default | Shown |
|---|---|---|
| Biome | Rainforest, Savanna, Desert, Shrubland, Steppe, Temperate forest, Wetland, Boreal forest, Tundra, Alpine, Erase | always |
| Plants | Trees, Bushes, Grass | always |
| Plant density | More, Less, Natural | always |
| Radius ([ ]), Soft edge, Strength | as in Terrain; strength 100% | always |
| Hint and error | | hint always |

Picking a biome makes the brush paint biomes; picking Plants or Plant density makes it paint plant density. Shift erases.

### Sky

See [Sky and atmosphere](sky-and-atmosphere.md), [Clouds](clouds.md) and [Weather](weather.md).

| Row | Range | Default |
|---|---|---|
| Time of day | 00:00 to 23:59, local, 1 minute steps | the current time |
| Season | Day 1 to 365 | the current day |
| Humidity | −1 (drier) to 1 (moister), 0.05 steps | 0 |
| Temperature | −10 to +10 °C, 0.5 steps | 0 |
| Stability | −1 (unstable) to 1 (stable), 0.05 steps | 0 |
| Wind strength | 0× to 3×, 0.1 steps | 1× |
| Weather speed | 0.25× to 2×, 0.25 steps | 1× |
| Pause weather | toggle | off |
| New weather | new random seed | seed 0 |

Each slider from Humidity down has a hint under it. Weather changes are undoable, one step per drag; time of day and season are not.

### Air

What the atmosphere is made of. All sliders follow a square law over their range, which gives fine control of small values.

The groups are folding cards, open at first; click a title to put a group away.

| Folding card | Row | Range |
|---|---|---|
| none | Planet: Earth, Mars-like, Dense, No air | a preset; none is marked after a change |
| Gas | Density | 0 to 20× |
| Gas | Colour it scatters | colour |
| Gas | Thins out over | 0.5 to 50 km |
| Dust | Amount | 0 to 100× |
| Dust | Dust colour | colour |
| Dust | Absorption | 0 to 100% |
| Dust | Dust thins out over | 0.5 to 50 km |
| Dust | Glow around the sun | 0 to 95% |
| Dust | Glow colour | −0.3 (redder) to 0.3 (bluer) |
| Absorbing layer | Strength | 0 to 20× |
| Absorbing layer | Colour it absorbs | colour |
| Absorbing layer | Altitude | 0 to 100 km |
| Absorbing layer | Thickness | 1 to 100 km |
| Whole atmosphere | Height | 20 to 200 km |
| Whole atmosphere | Light from the ground | 0 to 100% |
| Whole atmosphere | Clouds, Light shafts | toggle switches |

All are undoable.

### World

![The World tab with the world's name and its New, Export and Import buttons](../images/world-panel.webp)

*The World tab.*

| Row | Effect |
|---|---|
| Name | The world's name and file name |
| New… | Asks "Discard this world and start a new one?", then **Discard and start new** or **Cancel** |
| Export | Downloads `<name>.planet` |
| Import… | Loads a `.planet` file |
| Status | "Not saved yet" or "Saved hh:mm:ss", with "unsaved changes" |
| Error | Why saving, loading or the last button failed |

See [World files](world-files.md) and [Save and share a world](../how-to/save-and-share-a-world.md).

### Settings

All are kept in this browser, not in the world, and apply at once. The same two tabs, **Video** and **Pipeline**, are in the editor and in the [video settings](#video-settings-backslash) over the view.

#### Video

| Row | Effect | Default |
|---|---|---|
| UI scale | Size of the interface: 75, 90, 100, 110, 125 or 150 %, the editor's own window too | 100 % |
| Largest width | Greatest canvas width: 1280, 1920, 2560 or 3840 px, or the display's own | 1920 px |
| Super resolution | Scene pixels for each canvas pixel: 1, 1.25, 1.33, 1.5, 2 or 4×. Above 1× the canvas has the display's full width, whatever Largest width says | 1× |
| Adaptive super resolution | Draws fewer pixels while the GPU cannot keep up ([frame.md](frame.md#quality-scaling)) | On |
| (text) | The canvas and scene sizes in pixels | |
| Smooth edges (FXAA), a toggle switch | Smooths jagged edges | on |
| Ambient occlusion (SSAO), a toggle switch | Darkens creases and the foot of things ([frame.md](frame.md#ambient-occlusion)) | on |
| Motion blur, a toggle switch | Smears what passes the camera ([frame.md](frame.md#motion-blur)) | off |
| Bloom, a toggle switch | Light spreads around bright things | on |
| Bloom strength | 0 to 20 % of the image | 4 % |
| Brightness | −2 to +2 EV over the automatic exposure | 0 |
| Save memory (60 fps), a toggle switch | At most 60 frames a second, each started after the GPU has finished the last. For browsers that reload the page after a while | off |

#### Pipeline

A part that is off does no work: no updates for the picture, no compute, no shadows and no draws, so the [debug HUD](#debug-hud-backquote) shows what it costs. Its memory stays, so it comes back at once. Physics and collision stay as they are: while a game asks for trunks or rails, their cells and meshes are still kept up. A world without a part is not changed by its box.

| Row | Off, or lowered | Default |
|---|---|---|
| Flora, a tick box | No trees, shrubs or grass, near or far. The ground keeps its colour | ticked |
| Clouds, a tick box | No clouds or their shadows. The weather, rain included, goes on | ticked |
| Rivers and lakes, a tick box | No water in them: their beds show. The sea stays, and distant rivers stay painted on the ground | ticked |
| Roads, a tick box | No road, rail or bridge meshes. The ground stays painted | ticked |
| Towns, a tick box | No buildings, walls or hedges, in towns or [cities](cities.md). Fields and streets stay painted, and so do cities seen from far up, with their lights | ticked |
| Atmosphere, a tick box | No sky, haze, fog, sun shafts, sun, planets, stars or auroras: one colour behind the scene, which is still lit. Nothing changes on a world without air | ticked |
| Freeze detail where it is, a tick box | The ground stays split as seen from where the camera was when it was ticked. What is in view still follows the camera | unticked |
| Finest terrain level | The deepest level the terrain's tiles split to, 4 to 18 | 18 |

## Keys and mouse

Movement is described in [Navigation](navigation.md).

| Key | Action |
|---|---|
| Click the view | Capture the mouse (not in edit mode); Esc releases it, as browsers do |
| Drag | Turn the view (left or right button in edit mode; see [Editor](editor.md)) |
| W A S D | Move |
| Space, C | Up, down; Space jumps when walking. On a button the keyboard has reached, Space presses it instead |
| Q, E | Roll, when flying |
| Shift | Faster; flying, many times faster ([Navigation](navigation.md#flying)) |
| Wheel | Flight speed |
| F | Walk or fly |
| 1, 2, 3 (also numpad) | When flying, follow the sun, planet or start; again to stop |
| O | Hold an orbit, or end it ([Travel](#travel)) |
| [ ] | Time speed. In edit mode on Terrain or Biomes: brush radius |
| P | Pause time |
| H | Hide the interface |
| \` (backquote) | Debug HUD |
| \\ (backslash) | Video settings |
| N | Markers |
| V | Edit mode |
| Ctrl or ⌘ Z | Undo, while the panel is visible |
| Shift Ctrl or ⌘ Z, Ctrl or ⌘ Y | Redo |
| ← → Home End | Move between tabs when the tab strip has focus |
| ↑ ↓ | Move a line of tabs up or down |
| Enter, Esc in a field | Finish typing |

Editing keys, while the Features or Roads tab shows in edit mode:

| Key or mouse | Action |
|---|---|
| Esc | Leave the drawing tool; in Select, clear the selection |
| R, L, I / T | River, Lake, Island tool / Road tool |
| Click | Place a point, or select |
| Enter, double-click | Finish the feature being drawn |
| Backspace, Delete while drawing | Remove the last point |
| Delete, Backspace with a selection | Remove the point, or the feature when no point is selected |
| Shift+Delete | Remove the feature |
| Drag a point | Move it; Alt breaks smoothness |
| Double-click a curve | Add a point |

A double-click is two presses within 350 ms and 6 px.

Page shortcuts are ignored while typing in a field. In the panel's own window only V, undo, redo and the tool keys work.

## Failure screen

If the device cannot start or is lost, a card "The planet engine stopped" shows the reason and a **Reload** button (`showFatal` in `src/shell/fatal.ts`).

## How it works

- `#ui` is a layer over the canvas. `src/main.ts` creates `Hud`, `TimeControl` and `Studio` in it; the world shown adds its `PlacesMenu` and tabs (`src/globe.ts`).
- `Hud.update` runs once a frame. It measures frame intervals, moves the markers every frame and rewrites text every 100 ms, only where it changed.
- `Studio` (`src/studio/index.ts`) owns the panel, the undo history and the active `CanvasTool`. It listens for keys in the capture phase, so a key a tool takes does nothing else.
- `Panel` mounts a tab's content the first time it shows and calls its `refresh` each frame while visible.
- `CursorDistance` (`src/shell/cursor.ts`) reads one depth pixel with a compute shader at most every 100 ms, so the distance lags by a few frames.

## Interfaces

| Export | File | Use |
|---|---|---|
| `Hud`, `TimeControl`, `PlacesMenu`, `showFatal`, `holdLoading` | `src/shell/index.ts` | Built by `main.ts`, the menu by `globe.ts` |
| `TimeControl.timeScale` | `src/shell/time.ts` | 0 when paused |
| `Studio.add(tab, tool?)`, `Studio.history`, `Studio.replace(load)` | `src/studio/index.ts` | New tabs, undo, loading another world |
| `Tab`, `CanvasTool`, `Edit`, `Section` | `src/studio/types.ts` | Contracts for editor parts |

Kept in `localStorage`: `studio.tab`, `save-memory` and `video`.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 0.75 | | Interface scale at a UI scale of 100 % | `public/style.css` |
| 100 | ms | Readout and cursor distance interval | `src/shell/hud.ts`, `cursor.ts` |
| 300 | frames | Window for FPS and 1% low | `src/shell/hud.ts` |
| 10 frames, 30 s | | Loading screen ends | `src/shell/loading.ts` |
| 256 | MiB | Undo history | `src/studio/history.ts` |

## Cost

Not measured.

## Limits

- No touch controls for movement.
- The keys cannot be changed.
- The interface is in English only.
