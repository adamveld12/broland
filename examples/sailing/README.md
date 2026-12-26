# Sailing

A small sailing game on BROLAND, to read and copy: a yacht off a coast, the real sea and wind under it, and four buoys to round against the clock. [Sail a boat](../../docs/tutorials/sail-a-boat.md) explains how it is built.

It shows how to:

- draw your own meshes into the scene, lit by the engine (`broland.scene`);
- read water, wind and depth at points of your own (`broland.sim.probe`);
- take the camera (`broland.sim.look`);
- add a page of your own beside the engine, without copying it.

## Run

From the repository's root:

```sh
bun run example sailing
bunx serve dist-examples/sailing
```

Open the address in a browser with WebGPU.

| Key | |
|---|---|
| `A` `D` or `←` `→` | Rudder; let go and it centres |
| `W` `S` | Engine up, down |
| `Q` `E` or `↑` `↓` | Sheets in, out |
| `1` `2` | Mainsail, genoa |
| `C` | Chase, helm and side cameras |
| Drag | Look around |
| `R` | Start over |
| `P` | Pause |
| `V` or Edit world | The world editor. The game stands still until it closes |

## Files

| File | What it does |
|---|---|
| `index.html` | The page: the engine's script, then the kit's physics, then the game. |
| `main.ts` | The game: where to start, keys, camera, buoys, readings. |
| `boat.ts` | What is the boat's own: model, sails, helmsman's eye. |
| `buoys.ts` | The shapes of the buoys and the flag. |
| `style.css` | Where the card sits, and which of the engine's panels are hidden. |
| `files.json` | What the build copies as it is. |
| `boreal/` | The boat kit: model and sailing physics, [described there](boreal/README.md). |
| `../shared/model.ts`, `model.wgsl` | Reads a GLB and draws it lit; used by any example. |
| `../../scripts/build-example.ts` | Builds the engine and an example into one folder. |

## What it leaves out

The sails do not move, there is no wake, the boat casts no shadow, and nothing keeps waves out of the cockpit in a sea far rougher than the start's. The physics is a rough model: do not learn to sail from it.
