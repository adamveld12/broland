# API gaps

What BROLAND's API lacks for people who build simulators and games on it, grouped by use case and ordered by how much each gap blocks a real game.

## Sailing game

Also see Any game.

- [x] Setting the time of day and the weather: `broland.world.sky`, which the bush plane game uses. The sailing game still picks a daylight spot with suitable wind from 12 fixed places instead. [`src/world/index.ts`, `examples/sailing/main.ts`]
- [x] A way to keep the sea out of a hull: `sim.hull`. [`src/ocean/wake.ts`]
- [ ] A way to tell a camera jump from a clock or weather jump. `step.jumped` covers both, so the game ignores it to avoid restarting the boat (the bush plane game does the same). [`examples/sailing/main.ts`, `src/sim/index.ts`]
- [ ] A way to turn off the engine's mouse capture and movement keys (also the bush plane game). The game blocks the click itself. [`examples/sailing/main.ts`, `src/nav/input.ts`]
- [ ] A way for their own meshes to cast shadows (also the bush plane game). The boat and buoys cast none and do not shade themselves. [`src/scene.ts`, `examples/sailing/README.md`]
- [ ] A sea state that differs from place to place. There is one for the whole world, the camera's, and the game's buoys and boat all ride it. [`docs/reference/ocean.md`, `examples/sailing/main.ts`]
- [ ] Currents and tides. The water has waves only. [`docs/reference/ocean.md`]
- [ ] Surf, breaking waves and waves bent by the coast. Coasts have none. [`docs/reference/ocean.md`]
- [x] Wakes and other waves made by objects: `sim.hull` and `sim.splash`. [`docs/how-to/make-waves.md`]
- [ ] Waves for winds above about 20 m/s. The waves are made only up to that wind. [`docs/reference/simulator-api.md`]
- [ ] A view under water: the surface from beneath, dimmed light and no rain. A camera can go there, but nothing of the sea is drawn. [`examples/sailing/boat.ts`]
- [ ] Reflections of game objects and land in the water. It reflects only sky and clouds. [`docs/reference/ocean.md`]

## Bush plane game

Also see Sailing game (mouse capture, shadows, jumps) and Any game.

- [ ] Lights of a game's own that light the ground and things near them. The aircraft's taxi and landing lights only glow. [`examples/shared/model.ts`, `games/bushwhacker/client/rig.ts`]
- [ ] Runway or road grade set by a game. The world script overwrites the road's height profile itself. [`games/bushwhacker/client/airfields.ts`]
- [ ] Ground that matches the picture far from the camera. `ground` is that of the finest mesh while distant terrain is drawn coarser, and the markers are placed from `ground`. [`docs/reference/simulator-api.md`, `games/bushwhacker/client/markers.ts`]
- [ ] Room for more than 128 sample points across all probes. The markers look up one airfield at a time. [`src/sim/index.ts`, `games/bushwhacker/client/markers.ts`]
- [ ] A field of view a game can set. `sim.look` keeps 60°, the cockpit view included. [`docs/reference/simulator-api.md`, `games/bushwhacker/client/camera.ts`]
- [ ] Help in flying and on the ground for the jet and the transports. Only the bush plane has it. [`games/bushwhacker/client/pilot.ts`]
- [ ] Cargo to load through the transports' ramp. It only opens and closes. [`games/bushwhacker/client/main.ts`]
- [ ] The multiplayer game. Its relay, lobby and the other players' planes are built; it has not been load-tested with many players. [`docs/design/bushwhacker.md`]

## Car

Also see Any game.

- [ ] Tunnels and overpasses. Crossing roads always form a junction. [`docs/reference/roads.md`]
- [ ] Surface detail for roads: material, lanes, direction and median. Every roadway reads `"road"`, a dirt track the same as a motorway. [`docs/reference/simulator-api.md`, `src/sim/surface.ts`]
- [ ] A ground normal in a sample. The tutorial works it out from its four wheel points. [`docs/tutorials/drive-a-car.md`]
- [ ] Snow with depth in the terrain's shape. Snow adds no height to the ground and does not drift. [`docs/reference/rain-and-snow.md`, `docs/reference/simulator-api.md`]
- [ ] Lights of a game's own, such as headlights, and glowing surfaces. A game's meshes get the engine's sun and sky, and it cannot add a light. [`src/scene.ts`]
- [ ] Traffic signs, signals, crossings, roundabouts and parking. Roads have none. [`docs/reference/roads.md`]

## Backcountry game

Also see Any game.

- [ ] Fences and hedges that break. They stop every vehicle, the heaviest truck too. [`examples/backcountry/physics.ts`]
- [ ] Roofs, church towers and jutting upper floors that can be hit. A building's `blocks` reach only along its walls to the eaves. [`src/collision/index.ts`, `examples/backcountry/physics.ts`]
- [ ] Trees in hedges that can be hit. The hedge stops a vehicle, but not the parts of a tree that stand outside it. [`src/sim/collision.ts`, `src/towns/borders.ts`]
- [ ] A chase camera that stays out of houses. It goes through them. [`examples/backcountry/camera.ts`]

## Airplane from the tutorial

Also see Any game.

- [ ] Cloud data and visibility. The airplane has no icing, and a game cannot tell that it is inside cloud or fog. [`docs/tutorials/fly-an-airplane.md`, `docs/reference/simulator-api.md`]
- [ ] Terrain that keeps up with fast flight. Only a few tiles are made each frame, so coarse stand-ins show for a moment. [`docs/reference/terrain.md`]
- [ ] Air pressure that follows the weather. It depends on height and the air's density setting only. [`docs/reference/simulator-api.md`, `src/sim/index.ts`]

## Any game

- [ ] Shrubs and bridge supports that can be hit or asked for (car, airplane, bush planes). Vehicles pass through them; guardrails are reported by `sim.rails`, which only Backcountry uses. [`docs/reference/simulator-api.md`]
- [x] Cities of the planet's own, with roads between them, and `sim.cityBuildings` to test for their walls. [`docs/reference/cities.md`]
- [ ] Buildings of cities in `sim.collision`, which knows those of towns only. [`src/cities/index.ts`, `src/collision/index.ts`]
- [ ] City side streets as real roads: level, reported as `"road"` and with bridges. Only the avenues are; the rest is paint on the ground. [`src/cities/ground.wgsl`]
- [ ] Snow and rain on the roofs and walls of cities. [`src/cities/cities.wgsl`]
- [ ] Sound (all games). The engine and examples are silent; lightning only reports when thunder would arrive. [`src/lightning`, `docs/reference/simulator-api.md`]
- [ ] Rain, fresh snow depth and wetness at a sampled point (car, bush planes, airplane). Every point gets the camera's values. [`src/sim/index.ts`]
- [ ] Loading terrain, rivers and lakes away from the camera, and waiting for it (bush planes, any game with distant actors). Generated rivers and lakes exist only near the camera, so samples must be taken there. [`docs/reference/simulator-api.md`]
- [ ] An event for when the world is ready (bush planes, sailing). The bush plane game polls for `broland.world`, and the sailing game polls only for `broland`. [`src/main.ts`, `games/bushwhacker/client/main.ts`, `examples/sailing/main.ts`]
- [ ] Loading of textured, animated or node-transformed models (sailing, bush planes, car, airplane). `broland.scene` gives a raw render pass, the example's loader reads plain-colour GLB meshes, and games build other shapes in code. [`src/scene.ts`, `examples/shared/model.ts`]
- [ ] Moving water in flowing rivers (bush planes, sailing, car). Samples read them flat and still, but for wakes and splashes. [`docs/reference/rivers-and-lakes.md`, `src/sim/index.ts`]
- [ ] Queries for the nearest coast, lake or flat ground (sailing, bush planes, car, airplane). The games use hand-picked places or ask the player to fly to one. [`examples/sailing/main.ts`, `games/bushwhacker/client/main.ts`, `docs/tutorials/fly-an-airplane.md`]
- [ ] Labels and markers in the world (bush planes, sailing). The games draw their own cones, beacons, buoys and flag. [`games/bushwhacker/client/markers.ts`, `examples/sailing/main.ts`]
- [ ] Collision for a taken camera (all games). It passes through ground and water, so each game samples under it and lifts it. [`docs/reference/simulator-api.md`, `games/bushwhacker/client/camera.ts`]
- [ ] The sun, local time and camera position readable directly (sailing, bush planes). Both games read them from the view inside a scene draw callback. [`examples/sailing/main.ts`, `games/bushwhacker/client/main.ts`]

## Weather tuning

- [x] More rain on average. Terra's global mean is 2.8 mm a day; Earth's is about 2.7 to 3. [`src/precipitation/precipitation.wgsl`, `src/weather/map.wgsl`, `docs/explanation/rain-and-storms-in-depth.md`]
- [x] About 50% fewer lightning flashes: 400 a second over the globe (Earth has about 45). [`src/precipitation/precipitation.wgsl`, `docs/explanation/lightning-in-depth.md`]

## World files and editing

- [ ] Looking up roads from code (car, bush planes). `sim` only says whether a point is on a road. [`src/sim/index.ts`]
- [ ] Placing roads, rivers, lakes and paint from code (bush planes). The runways were made by a build script that writes the editor's data with engine internals. [`games/bushwhacker/client/airfields.ts`]
- [ ] Making a world file, with its weather, time and camera, from a supported API (bush planes). The script assembles and encodes it from internal modules. [`games/bushwhacker/client/airfields.ts`, `src/world/file.ts`]
- [ ] Loading a game's world without replacing the player's saved one. There is one world per browser and site, and `world.load` imports over it. [`docs/reference/world-files.md`, `src/main.ts`]
- [ ] Worlds that survive engine changes. There is no format migration, and terrain changes can move the ground under saved features. [`docs/reference/world-files.md`]

## Interface

- [ ] Input handling for games: claiming keys so that the engine's shortcuts do not also act. The bush plane game captures and stops key events, and the tutorials add their own listeners. [`games/bushwhacker/client/main.ts`, `docs/tutorials/drive-a-car.md`]
- [ ] A way to hide or choose the engine's panels from code. The games hide them by CSS selectors. [`examples/sailing/style.css`, `games/bushwhacker/client/style.css`]
- [ ] A public set of HUD parts (cards, rows, selectors). The games import the engine's internal interface modules. [`examples/sailing/main.ts`, `games/bushwhacker/client/hud.ts`]
- [ ] Notice that the editor has opened or closed, with the game paused and the camera released. Both games check `broland.editing` every step and do this themselves. [`src/main.ts`, `examples/sailing/main.ts`, `games/bushwhacker/client/main.ts`]
