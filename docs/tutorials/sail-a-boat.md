# Sail a boat

This page follows the sailing game in [`examples/sailing/`](../../examples/sailing/README.md) in the order you would build it. Unlike [drive a car](drive-a-car.md), it is not pasted into the console: it is a page of its own that draws its own vehicle. The calls are those of the [simulator API](../reference/simulator-api.md).

![A yacht under mainsail and genoa at sunset, with a card of readings](../images/sailing.webp)
*The finished game, seen from the side.*

Run it with `bun run example sailing`, then `bunx serve dist-examples/sailing`.

## 1. A page beside the engine

`index.html` loads the engine's script and then the game's. Nothing of the engine is copied: `scripts/build-example.ts` builds it and puts the game next to it. The engine leaves `window.broland` once it has a graphics device, so `main.ts` waits for it. Types come from the engine with `import type`.

## 2. Draw something

`broland.scene.add` gives you the main render pass every frame. `examples/shared/model.ts` makes one pipeline and draws the kit's GLB with it:

- The shader is the engine's `frame.wgsl`, its lighting (`scene.lighting.wgsl`) and [`model.wgsl`](../../examples/shared/model.wgsl), which calls `shade_surface`.
- The model matrix holds the boat's position **minus the camera's** (`view.surfacePos`), subtracted in JavaScript's 64 bits. Planet coordinates in 32 bits would jump by half a metre.
- Each node of the GLB is its own draw, so a sail can be hidden.

## 3. Find somewhere to sail

`main.ts` holds a dozen places off coasts, spread round the planet. It asks `probe.sample` for the wind 10 m above each, takes the sun's direction from the first frame's `view.sunOffset`, and starts at a place in daylight where the wind is nearest 8 m/s.

## 4. Float and sail

The kit's `Boreal.attach` does the physics: each step it samples water, depth and wind under the hull and at the masthead, and reports the boat's position and axes, which go to the draw of step 2. It starts under the camera, so the game hands it a `sim` whose `frame()` is the chosen place.

The keys only change `controls`: rudder, engine, sheet trim and the two sails.

## 5. Take the camera

`sim.look` every step. The chase and side cameras ease towards their places and follow the waves slowly, so that the horizon does not bob; the helm camera is fixed to the boat. A probe point at the camera keeps it above the water. The engine would capture the mouse on a click, which the game stops, and reads a drag to turn the view.

## 6. Something to do

The buoys are shapes made in code (`buoys.ts`) and drawn like the boat. Their points are sampled with the same probe, so each floats at `water.height` and leans with `water.normal`. One counts as rounded within 15 m, and the flag moves to the next.

## 7. Say what is going on

The card uses the engine's builders (`card`, `element`, `onKey` from `src/shell/dom.ts`), so it looks like the rest. `style.css` only places it and hides the engine's panels that would be in the way. In the editor, where the engine adds the class `editing` to `#ui`, it shows those panels and hides the card.

## 8. Let the player edit the world

`examples/shared/editing.ts` puts the editor over any game that takes the camera:

```ts
const edit = editing(broland, { subject: () => boatPosition, opened: () => held.clear() });
```

- On opening (V), the camera rises in a second to 150 m above `subject()`, looking down at 40°, and is then released with `sim.look(null)`: the engine's keys, mouse and editor tools work as in its own page. `opened` is called here.
- On closing, the camera flies back to where the game had it.
- While `edit.away` is true, move nothing, ignore the game's keys and do not call `sim.look`. Call `editing` before adding your own step listeners.

The game passes `step.jumped` as false to the physics, because the camera's flight back can look like a jump.
