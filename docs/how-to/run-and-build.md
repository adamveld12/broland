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

To start elsewhere, add `?at=Luna`, `?at=Mars`, `?at=Phobos` or `?at=Deimos` to the address. `?test` adds [calls for scripts](../reference/test-page.md) that go to places and take pictures.

There is no watch mode: after a change, build again and reload.

## Host it

Upload the contents of `dist/` to any static host. The [documentation site](#build-the-documentation-site) has the engine and the games ready to open. Serve it over https: WebGPU needs a secure page.

The build writes `index.html`, the licences, the font, and scripts and one style sheet with a content hash in their names, so a cached old script cannot run against a new page. It removes older hashed files from the output directory.

## Build elsewhere

```sh
bun scripts/build.ts <out directory> [page directory]
```

The defaults are `dist` and `public`. The page directory holds `index.html`, `style.css`, `hermes.css`, the font and `OFL.txt`.

## Build the documentation site

```sh
bun run docs
bunx serve dist-docs
```

`scripts/build-docs.ts` makes a page of each file in `docs/`, in the [design system](../reference/design-system.md). The menu is made from the lists in `docs/README.md`. The engine is built into `engine/` and each game of `examples/` into `examples/<name>/`, and the menu links to them.

Each git tag such as `v0.1.0` becomes a version at `engine/<tag>/`, which pages elsewhere [import](use-it-in-your-page.md). To release one, tag a commit of `main`: `git tag -s v0.2.0 -m v0.2.0 && git push origin v0.2.0`. Never move a tag. The build fails when a link leads nowhere or when a page is not in those lists.

`.gitea/workflows/docs.yml` publishes `main` at <https://broland-docs.surge.sh>, and each pull request at `broland-docs-pr-<number>.surge.sh`. It needs the secret `SURGE_TOKEN`, which `bunx surge token` prints.

On GitHub, `.github/workflows/pages.yml` publishes `main` to GitHub Pages, at <https://adamveld12.github.io/broland/>.

## Screenshot every place

```sh
bun scripts/screenshot-places.ts
```

It builds the engine, chooses each place of Terra's **Go to** menu in a headless Chrome and saves 640×360 pictures, without screen effects, to `dist-places/`, with `results.json` naming page and GPU errors and places that never finished loading. It needs Chrome: set `CHROME` to its path if it is not in the usual place. `.gitea/workflows/places.yml` does this on each pull request, uploads the pictures as an artifact and shows them in one comment, for you to look over; nothing compares them.

## If it does not start

| Message | Do |
|---|---|
| This browser does not support WebGPU | Update the browser or use another |
| WebGPU needs a secure page | Use `localhost` or https; a plain LAN address will not work |
| No graphics adapter is available | Turn on hardware acceleration |
| … allows N texture array layers and 512 are needed | Use another browser or a newer computer |
| The graphics device was lost | Reload |
| The page reloads by itself after a while | Turn on **Save memory (60 fps)** in the Settings tab (V) |
| Frames get slower the longer the page is open, as in Tern's browser | Turn on **Save memory (60 fps)**, which at least halves how fast it builds up; to be rid of it, close the page and open a new one |

Timestamp queries are optional. Without them the debug view shows no GPU time.

## See also

[Measure performance](measure-performance.md), [The frame](../reference/frame.md)
