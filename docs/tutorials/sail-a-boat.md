# Sail a boat

This page follows the sailing game in [`examples/sailing/`](../../examples/sailing/README.md) in the order you would build it. Unlike [drive a car](drive-a-car.md), it is not pasted into the console: it is a page of its own that draws its own vehicle. The calls are those of the [simulator API](../reference/simulator-api.md).

![A yacht under mainsail and genoa in the evening, with a card of readings](../images/sailing.webp)
*The finished game, seen from the side in the evening.*

[Play it](https://broland-docs.surge.sh/examples/sailing/), or run it with `bun run example sailing`, then `bunx serve dist-examples/sailing`.

## 1. A page beside the engine

`index.html` loads the engine's script and then the game's. Nothing of the engine is copied: `scripts/build-example.ts` builds it and puts the game next to it. The engine leaves `window.broland` once it has a graphics device, so `main.ts` waits for it. Types come from the engine with `import type`.

## 2. Draw something

`broland.scene.add` gives you the main render pass every frame. `examples/shared/model.ts` makes one pipeline and draws the kit's GLB with it:

- The shader is the engine's `frame.wgsl`, its lighting (`scene.lighting.wgsl`) and [`model.wgsl`](../../examples/shared/model.wgsl), which calls `shade_surface`.
- The model matrix holds the boat's position **minus the camera's** (`view.surfacePos`), subtracted in JavaScript's 64 bits. Planet coordinates in 32 bits would jump by half a metre.
- Each node of the GLB is its own draw, with its own matrix, so a part can be hidden or moved. A node's translation in the GLB is where it rests.

## 3. Find somewhere to sail

`main.ts` holds a dozen places off coasts, spread round the planet. It asks `probe.sample` for the wind 10 m above each, takes the sun's direction from the first frame's `view.sunOffset`, and starts at a place in daylight where the wind is nearest 8 m/s.

## 4. Float and sail

The kit's `Boreal.attach` does the physics (`motion.js` is loaded before it): each step it samples water, depth and wind under the hull and at the masthead, and reports the boat's position and axes, which go to the draw of step 2. It starts under the camera, so the game hands it a `sim` whose `frame()` is the chosen place.

The same pose goes to a [hull](../how-to/make-waves.md), `hull.move(position, forward, up)`, which gives the boat its wake and keeps the sea out of it. The buoys' probe is `sim.probe({ wakes: true })`, so that they rock when the boat passes; the boat's own samples leave wakes out.

The keys only change `controls`: rudder, engine, the two sheets and the two sails.

## 5. Move the parts

Start with one part, a wheel. `Model.move(name, matrix)` puts a node where a column-major 4×4 matrix says, in place of its translation. Each pose of the driver carries `motion`, the state of the machinery, and the kit's `BorealMotion.matrix(name, pivot, motion)` makes a node's matrix from it; `pivot` is the node's translation. The matrices are absolute, so nothing accumulates.

Then the rest:

- `boat.ts` lists which readings of `motion` each moving node depends on, and makes and uploads a matrix only when they change. Most parts stand still most of the time.
- `BorealMotion.shown(name, controls, cut)` says which nodes to draw: a lowered sail takes its sheet with it, and `cut` leaves what is inside and under the deck.
- The sails' matrices shear and the sheets' stretch. Normals then need the inverse transpose of the matrix, which `model.wgsl` works out from three cross products.
- The card shows the engine and propeller RPM and the turbine's output from the same `motion`.

## 6. Take the camera

`sim.look` every step. The chase and side cameras ease towards their places and follow the waves slowly, so that the horizon does not bob; the helm camera is fixed to the boat. So are the close cameras of `boat.ts` (wheels, propeller, turbine, interior), each a point of the model and where to look at it from. The engine lets a camera go under water but draws nothing of the sea from beneath. For the chase and side cameras, a probe point at the camera keeps them above the water. The engine would capture the mouse on a click, which the game stops, and reads a drag to turn the view.

## 7. Something to do

The buoys are shapes made in code (`buoys.ts`) and drawn like the boat. Their points are sampled with the same probe, so each floats at `water.height` and leans with `water.normal`. One counts as rounded within 15 m, and the flag moves to the next.

## 8. Say what is going on

The card uses the engine's builders (`card`, `element`, `onKey` from `src/shell/dom.ts`), so it looks like the rest. `style.css` only places it and hides the engine's panels that would be in the way. In the editor, where the engine adds the class `editing` to `#ui`, it shows those panels and hides the card.

## 9. Let the player edit the world

`examples/shared/editing.ts` puts the editor over any game that takes the camera:

```ts
const edit = editing(broland, { subject: () => boatPosition, opened: () => held.clear() });
```

- On opening (V), the camera rises in a second to 150 m above `subject()`, looking down at 40°, and is then released with `sim.look(null)`: the engine's keys, mouse and editor tools work as in its own page. `opened` is called here.
- On closing, the camera flies back to where the game had it.
- While `edit.away` is true, move nothing, ignore the game's keys and do not call `sim.look`. Call `editing` before adding your own step listeners.

The game passes `step.jumped` as false to the physics, because the camera's flight back can look like a jump.
