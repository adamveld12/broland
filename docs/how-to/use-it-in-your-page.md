# Use the engine in your own page

Nothing to install or build: one import puts the planet in a page of yours, on any site.

## Start

Save this as `index.html`:

```html
<!doctype html>
<meta charset="utf-8">
<title>My planet</title>
<script type="module">
  import broland from "https://broland-docs.surge.sh/engine/VERSION/broland.js";

  // Lift the camera straight up from where it starts, looking north.
  const { sim } = broland;
  const here = sim.frame();
  let height = 2000;
  sim.onStep(({ dt }) => {
    height += 20 * dt;
    sim.look({ position: here.point(0, 0, height), forward: here.north });
  });
</script>
```

Serve the folder, for example with `bunx serve`, and open it on `localhost`. WebGPU needs https or `localhost`, and a current Chrome, Edge or Safari.

Only the planet, without code of your own:

```html
<script type="module" src="https://broland-docs.surge.sh/engine/VERSION/broland.js"></script>
```

## What you get

The import waits until the engine runs and the world saved in the browser has loaded. It then gives the same object as `window.broland`:

| Member | For |
|---|---|
| `sim` | Reading ground, water, wind and weather, and taking the camera: [simulator API](../reference/simulator-api.md) |
| `scene` | [Drawing your own things](../reference/simulator-api.md#drawing-into-the-scene) in the engine's light |
| `world`, `editing` | [Loading a world file](../reference/simulator-api.md#world-and-editor), and knowing when the player edits |
| `lightning` | [Flashes and their thunder](../reference/lightning.md) |

- The engine fills the whole page, with its own interface. There is no way yet to put it in a part of one.
- Its style sheet comes before yours, so yours wins. The interface is in `#ui`.
- The saved world belongs to your site's address, not to this one.
- For a larger game with its own models, see [Sail a boat](../tutorials/sail-a-boat.md).

## Licence

[Apache 2.0](../../LICENSE): use it, change it and sell what you make with it. Copies of the engine keep `LICENSE.txt`, which also holds the notice of the ocean code by INRIA, and `OFL.txt` for the font.

## Versions

A version's address never changes what it serves, so a page keeps working. Below 1.0, a new version may change the API.

<!-- versions -->

`https://broland-docs.surge.sh/engine/broland.js`, without a version, is the newest state of `main`. It can change at any time: use it to try things, not to publish.
