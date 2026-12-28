---
name: broland-example-game
description: "Make or change an example game on BROLAND in examples/: put in a model kit, draw it and move its parts, set up cameras, keys, readings and the editor pause, build and test it. Use when asked for a new demo or game, or when a kit of models or physics is delivered or updated."
---

# An example game

A game is a page of its own that loads the engine, unchanged, and then itself. It is read by developers to learn from, so keep it short and plain. Copy the shape of `examples/sailing/` (one vehicle, physics from a kit) or `games/bushwhacker/client/` (several vehicles, a world of its own, gauges); `docs/tutorials/sail-a-boat.md` and `bush-planes.md` explain them in the order they are built.

| File in `examples/<name>/` | What it is |
|---|---|
| `index.html` | The engine's script `main.js`, the kit's plain scripts, then `game.js`, in this order. The build fills in the names. |
| `main.ts` | The game: start, keys, cameras, readings. |
| `<vehicle>.ts` | What is the vehicle's own: moving parts and where the cameras sit. |
| `style.css` | Where the card goes, and which engine panels are hidden. Never how things look. |
| `files.json` | What the build copies as it is: name in the output, then path in the example. |
| `assets/` | The kit as delivered. |
| `README.md` | Keys, files, and what is left out. |

Shared by all games, in `examples/shared/`: `model.ts` reads a GLB and draws it with the engine's light, `draw.ts` draws one in a small canvas without the engine, `screen.ts` shows a canvas on a mesh, for gauges and maps, `editing.ts` gives the camera to the editor and back, and `broland.ts` has the type of `window.broland`. Add a file there only when two games need it.

## The kit

1. Read its README and its code for hooks before writing anything: it often has the physics, the motion of parts and the readings already.
2. List the nodes of the GLB with their translations, cameras, textures and materials. `loadGlb` takes plain colours and translations, and leaves out glass; it knows no textures, rotations or scales.
3. Copy it into `assets/` and leave it as it is. What the game needs otherwise goes in the game, for example a `sim` of your own making whose `frame()` is the start place.
4. A fault in the kit is told to its owner. When they want it fixed, fix the original, run the kit's own tests, rebuild its pages, and copy it in again.
5. Check directions by numbers and by eye: which side the wind comes from and which way sails, rudders, propellers and vanes turn. A kit's own tests can pass with a sign wrong.

## The page

- Wait for `window.broland`: it is there once the engine has a graphics device. `broland.world` and `broland.editing` come later, with the saved world.
- Villages, farmland, old towns and single buildings for the game come from `broland.towns` (`docs/reference/simulator-api.md`).
- Draw with `scene.add((pass, view) => model.draw(pass, view, position, axes))`. Positions are in 64 bits until the camera is subtracted.
- Move a part with `Model.move(name, matrix)`. The matrix takes the place of the node's translation. Send it only when it changed.
- A thing in the sea gets a `sim.hull`, moved every step, and closed when it starts over. What floats and should rock samples with `sim.probe({ wakes: true, except: hull })`.
- The game's keys must not reach the engine: listen on the window in the capture phase, and stop those you use. Let every key through while the editor is open. Release held keys on `blur`.
- The engine captures the mouse on a click. Stop the click on the canvas, except in the editor.
- A screen over the view is a child of `#ui` with `aria-modal="true"`: the editor then leaves the keys alone. Stop them for the rest of the engine yourself, as `games/bushwhacker/client/main.ts` does.
- Call `editing()` before adding your step listeners, and do nothing in them while `away` is true.
- A game with a world of its own keeps it as a `.planet` file, and loads it with `broland.world.load` only if `broland.world.name` is another: it replaces the player's saved world, so say so. A script beside it makes the file, as `airfields.ts` does.
- Build the card and its rows with `card` and `element` from `src/shell/dom.ts` (see `hermes-ui`). Keep it clear of the bottom left card, which opens the editor, in a window 773 px high.

## Build and test

```sh
mise exec -- bun run check
mise exec -- bun run example <name> /tmp/broland/<name>
```

Play it with real keys, as `broland-test-in-browser` says: the start, every key, every camera, a crash or grounding and starting over, the editor opened in mid-motion and closed, pause, and a reload. Look at each moving part from close by.

## With it

- A tutorial in `docs/tutorials/`, listed in `docs/README.md`, with one picture (WebP, at most 1600 px wide and 250 KB).
- The documentation site builds every game under `examples/`, and each `games/<name>/client/` to `games/<name>/`, and links to it by the first heading of its README. Link to it from the tutorial and from `docs/README.md` as `https://broland-docs.surge.sh/examples/<name>/`.
- What the engine could not do goes in `TODO.md`, under the game, with the file that works round it.
