# Run and build

Get the engine running on your machine and make a build you can host.

## Before you start

- [mise](https://mise.jdx.dev/), which installs the Bun version named in `mise.toml`.
- A browser with WebGPU: a current Chrome, Edge or Safari.
- A graphics device that allows 512 texture array layers.

## Steps

1. In the repository root, install the tools and packages:

   ```sh
   mise install
   bun install
   ```

2. Check the types:

   ```sh
   bun run check
   ```

3. Build into `dist/`:

   ```sh
   bun run build
   ```

4. Serve it:

   ```sh
   bun run serve
   ```

5. Open the address it prints, on `localhost`.

There is no watch mode: after a change, build again and reload.

## Host it

Upload the contents of `dist/` to any static host. Serve it over https: WebGPU needs a secure page.

The build writes `index.html`, the font and its licence, and scripts and one style sheet with a content hash in their names, so a cached old script cannot run against a new page. It removes older hashed files from the output directory.

## Build elsewhere

```sh
bun scripts/build.ts <out directory> [page directory]
```

The defaults are `dist` and `public`. The page directory holds `index.html`, `style.css`, `hermes.css`, the font and `OFL.txt`.

## If it does not start

| Message | Do |
|---|---|
| This browser does not support WebGPU | Update the browser or use another |
| WebGPU needs a secure page | Use `localhost` or https; a plain LAN address will not work |
| No graphics adapter is available | Turn on hardware acceleration |
| … allows N texture array layers and 512 are needed | Use another browser or a newer computer |
| The graphics device was lost | Reload |
| The page reloads by itself after a while | Turn on **Save memory (60 fps)** in the Settings tab (V) |

Timestamp queries are optional. Without them the debug view shows no GPU time.

## See also

[Measure performance](measure-performance.md), [The frame](../reference/frame.md)
