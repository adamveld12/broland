# Test page

With `?test` in the address, the engine's page also has `broland.test`: what a script or a coding agent needs to go somewhere, wait until it has loaded, take a picture and read what went wrong. It works for the engine and for every game built on it, on a build of your own and on the published site. The code is `src/testing.ts`.

```js
const { test } = broland;
await test.go("Desert");
await test.set({ hour: 17, weather: { humidity: 0.5 } });
const picture = await test.picture(); // a PNG as a data URL
console.log(test.state, test.errors, await test.measure());
```

Paste it into the console of `…/engine/?test`, or `…/engine/?test&at=Luna` for another world.

## What the page does differently

| With `?test` | Why |
|---|---|
| The saved world is neither read nor written. What is saved lasts as long as the page | Each test starts the same, and your own world is safe |
| Frames go on while the page is hidden, at most 10 a second | Browsers ask a hidden page for no frames, so a test would wait for ever. They may slow it down further |
| Keys stay held when the page loses the focus | A script that sends keys rarely has it |
| GPU errors go to `test.errors` in place of the console | A broken shader fails several times a frame |

Settings that the browser keeps, such as the resolution, count as they do without `?test`.

## Calls

All that move the camera or change the world resolve when the picture is complete. They fail with a message that says what is missing, and at once if there is any error.

| Call | What it does |
|---|---|
| `ready(seconds = 60)` | Waits until all that is in view has loaded and the exposure rests for 15 frames |
| `places` | The names in the [Go to](interface.md#go-to) menu of this world |
| `go(name)` | Goes to one of them |
| `stand({ lat, lon, up = 1.8, heading = 0, down = 5 })` | Holds the camera `up` metres above the ground or water, looking `down` degrees below level, `heading` degrees clockwise from north. `broland.sim.look(null)` gives it back to the keys |
| `set({ time, day, hour, weather })` | Sets the clock and the weather. `time` is `sim.time` in seconds; `day` and `hour` are as the Sky tab shows them; `weather` has any of `humidity`, `temperature`, `stability`, `wind`, `speed`, `paused` and `seed`. Only Terra's weather can be set |
| `picture()` | The next frame as a PNG in a data URL, without the interface |
| `hold(codes, seconds)` | Holds one or more keys, such as `"KeyW"` or `["KeyW", "ShiftLeft"]`, and lets go |
| `measure(seconds = 5)` | Frame times, GPU time, CPU time, GPU memory and render scale, see below |
| `state` | World, place, clock, weather, and the page as the browser sees it |
| `errors` | What went wrong so far, each once: GPU errors, shaders with their line, scripts, a lost device |

`measure` gives `frameMs` (`median`, `worst`), `gpuMs` (`least`, `median`; null if the browser does not tell), `cpuMs`, `gpuBytes` and `renderScale`. `cpuMs` is a running average.

`measure` and `state` both have `hidden`, `focus`, `window`, `pixelRatio` and `canvas`. Keep them with every number: some faults show only at one size, or only while the page is hidden. Times of a hidden page say nothing about speed.

## Limits

- `ready` knows what loads, not whether it looks right. Look at the picture.
- WebKit freezes a page after about half a minute of endless GPU errors, with or without `?test`. The calls fail long before that.
- `go("Rain")` and `go("Thunderstorm")` fail if there is none just now.
