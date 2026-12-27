# How to leave tracks in snow and mud

Press the tracks of wheels, feet or skis into the ground, and let the ground slow down what drives on it. Paste the code into the browser console of the [engine](https://broland-docs.surge.sh/engine/), or put it into your game. [Snow and mud tracks in depth](../explanation/tracks-in-depth.md) explains how it works.

![A sand rail on a snowfield, with the curved tracks of its four wheels in front of it.](../images/tracks-backcountry-snow.webp)
*[Backcountry](https://broland-docs.surge.sh/examples/backcountry/) at Whiteout Flats. The game draws the car; the engine draws the tracks.*

## Go where the ground is soft

Choose a place in the [Go to](../reference/interface.md#go-to) menu:

| Place | Ground | Deepest track |
|---|---|---:|
| Tundra | Snow | 25 cm |
| Wetland | Mud under dense plants; sand at the water's edge | 25 cm |
| Rainforest | Mud | about 16 cm |
| Desert | Sand | 12 cm |
| Shrubland | Earth | 3 cm when dry, 25 cm after rain |

Then ask how soft it is where you stand:

```js
const [s] = await broland.sim.read();
console.log(s.surface.kind, `takes tracks up to ${(s.soft * 25).toFixed(0)} cm deep`);
```

## Press a pair of tracks

`sim.press(from, to, width, load)` presses one stretch of track. This draws two tyre tracks in a curve to the north, and puts the camera behind them.

```js
const sim = broland.sim;
const here = sim.frame();
const [{ ground }] = await sim.read();
const x = (ahead) => 3 * Math.sin(ahead / 9);
for (let ahead = 3; ahead < 40; ahead += 0.5) {
  for (const right of [-0.8, 0.8]) {
    sim.press(here.point(right + x(ahead), ahead), here.point(right + x(ahead + 0.5), ahead + 0.5), 0.35, 1);
  }
}
sim.look({ position: here.point(0, 0, ground + 2.6), forward: here.north.map((v, i) => v - 0.3 * here.up[i]) });
// To give the camera back: sim.look(null);
```

![Two curved tyre tracks across a snowfield.](../images/tracks-snow.webp)
*Snow, in the tundra.*

![Two curved tyre tracks in orange sand.](../images/tracks-sand.webp)
*The same code in the desert.*

Press short stretches. The engine looks at the ground once for each, in its middle, so one long stretch across a road and a field would come out the same all the way.

## Leave tracks behind a moving wheel

Keep the place where each wheel last touched the ground, and press from there to where it is now. This rolls two wheels round a circle.

```js
const sim = broland.sim;
const here = sim.frame();
const wheels = [-0.8, 0.8].map((right) => ({ right, width: 0.35, last: null }));

// `load`: 1 is the wheel's fair share of the weight, 0 is in the air.
function roll(wheel, at, load) {
  if (load <= 0) {
    wheel.last = null; // no track across a jump
    return;
  }
  if (wheel.last) {
    if (Math.hypot(...at.map((v, i) => v - wheel.last[i])) < 0.05) return;
    sim.press(wheel.last, at, wheel.width, Math.min(1, load));
  }
  wheel.last = at;
}

let angle = 0;
const stop = sim.onStep((step) => {
  if (step.jumped) for (const wheel of wheels) wheel.last = null;
  angle += 0.6 * step.dt;
  for (const wheel of wheels) {
    const r = 8 + wheel.right;
    roll(wheel, here.point(r * Math.cos(angle), 14 + r * Math.sin(angle)), 1);
  }
});
// To end: stop();
```

![A ring of two parallel tyre tracks on a snowfield.](../images/tracks-circle.webp)
*After one round.*

In a game, give `roll` three things from your suspension:

- **`at`**: where the tyre touches the ground, with its real height. On a bridge the engine then knows that the wheel is on the deck, and leaves the ground below alone.
- **`load`**: the force on the wheel, divided by the vehicle's weight over its number of wheels.
- **When it is in the air**: a load of 0, so that a jump leaves a gap.

Backcountry does this at the end of `step` in `examples/backcountry/physics.ts`.

## Make soft ground slow the vehicle

Each sample of a [probe](../reference/simulator-api.md#samples) has `soft`, from 0 on firm ground to 1 where a wheel sinks 25 cm. Backcountry turns it into drag and lost grip:

```js
const GRIP = { road: 1, rock: 0.9, dirt: 0.8, grass: 0.65, sand: 0.6, water: 0.4, snow: 0.35, ice: 0.12 };
const [s] = await broland.sim.read();
const load = 3000; // newtons on this wheel
const grip = GRIP[s.surface.kind] * (1 - 0.2 * s.surface.wetness) * (1 - 0.35 * s.soft) * load;
const drag = (0.015 + 0.12 * s.soft) * load;
console.log(`${s.surface.kind}: ${drag.toFixed(0)} N to roll, ${grip.toFixed(0)} N of grip`);
```

The wheel sinks by itself: `ground` already has the track taken off, so a suspension that stands on `ground` rides in it. `track` is the depth of the track there.

## Make mud with rain

Grass and earth turn to mud as they get wet. Open **Edit world**, and on the Sky tab set **Humidity** to 1 and **Stability** to −1. Where that brings rain, the ground gets soft. With [`?test`](../reference/test-page.md) in the address you can do it from the console. This goes to open earth in the desert, on a morning with rain:

```js
await broland.test.stand({ lat: -34.41, lon: -166.12655 });
await broland.test.set({ day: 1, hour: 10, weather: { humidity: 1, stability: -1 } });
```

Run the code for a pair of tracks again:

![Dark, glossy tyre tracks with wet edges in brown mud, puddles behind them.](../images/tracks-mud.webp)
*In the rain: 25 cm deep, with water in the bottom.*

![Faint tyre tracks on the same ground, dry.](../images/tracks-dry.webp)
*The same place and code with humidity −1 and stability 1: 3 cm.*

In a forest, very humid air also brings fog, which can hide the tracks.

## Leave footprints

A footprint is a short, narrow stretch with less load.

```js
const sim = broland.sim;
const here = sim.frame();
const [{ ground }] = await sim.read();
for (let i = 0; i < 40; i++) {
  const right = i % 2 ? 0.14 : -0.14, ahead = 2 + 0.65 * i;
  sim.press(here.point(right, ahead), here.point(right, ahead + 0.18), 0.22, 0.7);
}
sim.look({ position: here.point(0, 0, ground + 1.7), forward: here.north.map((v, i) => v - 0.5 * here.up[i]) });
```

![A line of footprints leading away across snow.](../images/tracks-footprints.webp)

The ground keeps a value every 10 cm, so anything narrower than about 20 cm loses its shape.

## If you see no tracks

| Check | Why |
|---|---|
| `soft` is 0 | Road, rock, ice and water take no tracks |
| The camera is within 60 m, and lower than 80 m | Tracks are not drawn further away. They have depth only within 30 m |
| Plants are in the way | Tracks do not flatten grass or shrubs |
| `width` is in metres, `load` between 0 and 1 | A load of 0 presses nothing |
| `from` and `to` are at the height of the ground, or below | Points on or above a bridge press nothing |
| It is snowing or raining hard | Snow fills tracks, and heavy rain smooths mud |

See also: [`sim.press`](../reference/simulator-api.md#ruts), [sample the ground](sample-the-ground.md), [build an offroad game](../tutorials/offroad-game.md).
