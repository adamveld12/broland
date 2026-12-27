---
name: broland-test-in-browser
description: "Build BROLAND and look at a change in the running page: open it, set place, weather and time, take pictures, read GPU errors. Use after any change to a shader, the terrain, water, plants, roads, sky or interface, and before calling such a change done."
---

# Look at a change in the running page

A type check says nothing about WGSL or about the picture. Every visible change is looked at, before and after.

## Build, then load

```sh
mise exec -- bun run check
mise exec -- bun scripts/build.ts /tmp/broland/new
```

- Build to a folder outside the repository. Never build and load the page at the same time: the page then gets half a build.
- Make the old build too, from `main`, and compare the two at the same place, time and weather.

## Helpers

The page does the work: with `?test` in its address it has `broland.test`, which goes to places, waits until all has loaded, takes pictures and keeps errors (`docs/reference/test-page.md`). `page.js` beside this file opens it from omp's JavaScript kernel:

```js
(0, eval)(await Bun.file(".agents/skills/broland-test-in-browser/page.js").text());
await openAt("/tmp/broland/new", "new");
await page("go('Storm at sea')");
await page("set({ hour: 17, weather: { wind: 2 } })");
print(await shoot("/tmp/broland/storm.png"));
await shut();
```

- `openAt(folder, name, query)` serves the build and opens it, with a query such as `"at=Luna"`. In place of the folder it takes an address, such as that of the published site. It fails with the shader and line if the page has errors.
- `page(call)` runs any call of `broland.test`: `go`, `stand`, `set`, `hold`, `measure`, `state`, `errors`. They wait by themselves: add no sleeps.
- `shoot(file)` saves the picture and gives the place, clock, weather and window it was taken in. Report these with it.
- For the interface use `tab.screenshot({ selector })` and `tab.click`.
- An example game is built with `mise exec -- bun run example <name> <folder>`, and opened the same way.
- At most three browsers run on the machine at once, for all agents together. `openAt` waits for a free place and `shut` gives it back, so open late, look at everything in one go, and shut at once. Never open the page in another way.
- `openAt` can wait for minutes: give the cell a timeout of 1500 s.

**Do not write a tool of your own** for any of this, and add no hooks to `src/main.ts`. If `broland.test` lacks something that others will need too, add it to `src/testing.ts` and its page in the docs. For a look into one system, put what you need on `window` in a copy of the source, never in a commit.

## Before believing a picture

- A shader that fails to compile often leaves a picture that looks nearly right. Every call of `page` fails on it; after your own calls read `page("errors")`.
- One look before and one after, at one place, is enough for most changes. Do not repeat captures to study their noise: clouds move and tiles load in another order.
- For land, plants and clouds look from three distances: standing, 100 m up, and a few kilometres up. Many faults show at only one of them.
- For anything that can shimmer or pop, look while moving, or take two pictures a moment apart.
- Judge numbers by measuring and looks by looking. A check that passes over a wrong picture is a wrong check.

## A lost graphics device or slow frames

Several copies of the engine at once share one GPU. Reload and go on. Look for a cause only when it happens with one copy running. For frame times see the `broland-measure-performance` skill.
