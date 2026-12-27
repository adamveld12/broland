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

## Helpers for omp's JavaScript kernel

`page.js` beside this file holds them. Load it into the kernel, then:

```js
await openAt("/tmp/broland/new", "new");
await wx({ wind: 1, humid: 0, stab: 0 });
await temp(0);
await go("Storm at sea", 6000);
await inside("/tmp/broland/storm.png");
print(await gpuErrors(), await lost());
await shut();
```

- Set wind 1, humidity 0, stability 0 and temperature 0 first. The page saves its world, so the last test's weather is still there.
- `go` takes the exact names in `src/shell/places.ts`.
- `inside` saves the canvas alone. For the interface use `tab.screenshot({ selector })`.
- `stand(lat, lon, up, down, heading)` takes the camera anywhere. Give it back with `broland.sim.look(null)` before using the editor or the keys.

- Tern takes the focus from the page about 45 ms after an injected key press. The window's `blur` then releases held keys, so a key cannot be held down. Leave out the `blur` listener in the test build only.
- An example game is built with `mise exec -- bun run example <name> <folder>`, and opened the same way.
- At most three browsers run on the machine at once, for all agents together. `openAt` waits for a free place and `shut` gives it back, so open late, look at everything in one go, and shut at once. Never open the page in another way.
- `openAt` can wait for minutes: give the cell a timeout of 1500 s.

## Before believing a picture

- Wait until terrain and plants have loaded and the exposure is still: 5 to 10 seconds after a jump.
- A shader that fails to compile often leaves a picture that looks nearly right. Read `gpuErrors()` each time.
- One look before and one after, at one place, is enough for most changes. Do not repeat captures to study their noise: clouds move and tiles load in another order.
- For land, plants and clouds look from three distances: standing, 100 m up, and a few kilometres up. Many faults show at only one of them.
- For anything that can shimmer or pop, look while moving, or take two pictures a moment apart.
- Judge numbers by measuring and looks by looking. A check that passes over a wrong picture is a wrong check.

## A lost graphics device or slow frames

Several copies of the engine at once share one GPU. Reload and go on. Look for a cause only when it happens with one copy running. For frame times see the `broland-measure-performance` skill.
