# Build a bush plane game

`games/bushwhacker/client/` is a game beside the engine, and the start of [Bushwhacker](../explanation/bushwhacker.md): a bush plane on wheels, floats or skis, a jet and two transports, airfields in every biome and hops between them. [Play it](https://bushwhacker.vdhsn.com); its keys and limits are in [its README](https://git.vdhsn.com/adam/planet-engine/src/branch/main/games/bushwhacker/client/README.md), and the [flight lab](https://broland-docs.surge.sh/examples/flight-lab/) shows the aircraft and their numbers. This page goes through it in the order you would build it. The calls it uses are in the [simulator API](../reference/simulator-api.md).

![From the pilot's seat of a yellow bush plane: the gauges, and a runway in the forest ahead](../images/bush-planes.webp)

```sh
mise exec -- bun run example bushwhacker
mise exec -- bunx serve dist-examples/bushwhacker
```

## 1. A page beside the engine

The build (`scripts/build-example.ts`) builds the engine, then your `main.ts`, and writes your `index.html`, which loads the engine's script and then yours. Wait for `window.broland`, and import the engine's types with `import type`. `files.json` names what is copied as it is: the kit, its models and the world. What the game imports, such as `assets/instruments.mjs`, is bundled with it instead.

## 2. Fly something

The kit (`assets/bush-planes.js`) is the flight model: forces on each wing, the tail, the engine and every wheel, ski and float, with fuel that burns ([its description](https://git.vdhsn.com/adam/planet-engine/src/branch/main/games/bushwhacker/client/assets/FLIGHT-MODEL.md)). Each step it samples the ground, water, wind and air under the plane's points, moves the plane and hands you its position and axes. `flight.ts` gives it a simulator of its own making: `frame` puts the plane on a runway instead of under the camera, and `onStep` never reports a jump, which would start the plane over. A lake exists only once the camera has been near it, so on water it looks at the place and tells the kit that nothing is ready until the water is.

The kit knows ground and water. A frozen lake is sampled as water over its bed, so where the ice carries, `ice.ts` hands the kit ground at the top of the ice instead. The kit's friction is the same on any ground: after each step `ice.ts` works out the braking and side forces at each wheel or ski again, and gives back three quarters of them where `surface.kind` is ice.

Keys are all or nothing, which is more than such a plane forgives. `pilot.ts` stands between them and the bush plane's controls, and **Flight assistance** on the card's **Controls** tab takes it away. It also keeps what the switches were set to (gear, spoilers, engines, trims), for the keys and the switches in the cockpit alike.

An air start is the kit's: `mount` with `start: "air"` and a height. The bush plane's three gears share one model, `tandem.glb`: the game hides the nodes of the other two, and a change of gear on an airfield mounts the new one where the plane stands, with the same fuel.

## 3. Draw it

`examples/shared/model.ts` reads a GLB and draws it through `broland.scene`, lit by the engine's sun and sky. The propellers are nodes turned with `model.move`. So are the control surfaces, gear, ramp, stick and levers: `rig.ts` asks the kit's `airframe.mjs` how each stands. Lamps are nodes too, lit with `model.glow`. Nodes without a mesh are passed over, and glass is left out, so that the pilot can see out.

## 4. Take the camera

`camera.ts` calls `sim.look` every step, after the plane has moved. The eye's offset from the plane is smoothed, not the eye itself, so the camera does not lag at speed. A probe under the eye keeps it above the ground.

## 5. Sit in it

Each model carries a camera node, `PilotEye`, and a mesh with texture coordinates, `InstrumentPanel`. The pilot's view is that eye, fixed in the plane, with its downward tilt; a drag turns the head.

The gauges are a picture: `cockpit.ts` has the kit's `paintPanel` paint the flight's numbers on a canvas, and `examples/shared/screen.ts` copies the canvas to a texture and draws it on the panel. It does so only in the pilot's view, at most 30 times a second; the other views show the panel's last picture.

A screen gives its own light. The engine multiplies the scene by an exposure that changes about tenfold between day and night, so `screen.wgsl` divides it out, then dims the picture a little in the dark.

## 6. Make the places

The jet and the transports need long airfields, of 2000 m or more (`LONG` in `airfields-shared.ts`), and the Polar has one of snow. Runways are made with the engine's own editor code, headless (`airfields.ts`): each is a road whose height profile is replaced by a straight grade, with the trees painted away around it. The script writes `airfields.planet`, a [world file](../reference/world-files.md). Snow strips are the snow field levelled with the editor's flatten brush; water lanes are the water as it is, on lakes and on sheltered coasts, and ice strips are frozen lakes as they are, where the ice carries all the way along. The game loads the file with `broland.world.load`, only when the loaded world has another name, so that the player's edits stay. A new name therefore replaces every player's stored world with the new airfields.

## 7. Mark them

`markers.ts` makes cones, boards, buoys, windsocks and beacons from a few tapered tubes. It stands them on the ground with `sim.read`, and turns each windsock with the sample's `wind`. The nearest buoys float: a probe with `wakes: true` gives the height and slope of the water under each, so they rock on the waves and when a plane goes by.

`floats.ts` gives each of the Osprey's floats a [hull](../how-to/make-waves.md), which makes its wake and keeps the water out of it, lifts it at takeoff, and splashes at touchdown. The kit itself rides the waves: it samples the water under eight points of the floats.

## 8. Keep score

`main.ts` counts a flight from 3 m above the ground until the plane is at rest, keeps the sink speed of the touchdown, and names the airfield whose runway it stopped on. `surface.kind` tells whether the gear suits what it touched.

## 9. Choose before you fly

`lobby.ts` is the screen at the start: a name and who is on, then the plane, its gear and the airfield, and, when you fly alone, the weather. `skies.ts` lists the weathers, and `broland.world.sky` shows the chosen one without saving it, so that the next visit and a joined flight have the usual sky. `net.ts` asks the relay who is closest, joins over WebRTC and sends the plane's state ten times a second; without a relay you fly alone. `turntable.ts` shows the chosen plane turning in a canvas of its own, with the small renderer of `examples/shared/draw.ts` and not the engine's.

The lobby is a dialog over the whole view. While it is not hidden, the game keeps every key from the engine, so that they go to the name being typed.

## 10. Be only a game

`data-game` on the page's `body` leaves the world editor, the time speeds, travel and the help out of the engine's page. Its card keeps the Pause button, and `hud.ts` puts its tabs (Flight, Nav, Players, Controls) above it. `broland.settings` opens the engine's video settings from a gear of the game's (`settings.ts`), and the game holds the plane by not stepping it while they are open, so that the others fly on. `goal.ts` marks the goal with the engine's `MarkLayer`, which also draws the arrow to what is out of view.
