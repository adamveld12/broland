# Martian sunset

On Mars the sky round a setting Sun is blue, and turns grey, then brown, away from it. The dust throws blue light further forward than red.

![A small white Sun in a blue glow over a flat dark plain under a brown sky.](../images/gallery-martian-sunset-5-degrees.webp)
*Clock 35,956 s, the Sun 5° up.*

## When

The spot is **Northern plains**, 40° N, 150° E, with a low, clear horizon. It is the first sunset after the clock's start, on day 1 of 668. The Sun is 0.35° across. Heights are above level, not above the hills on the horizon.

| What | Clock, s | Time of day | Sun's height | Direction |
| --- | --- | --- | --- | --- |
| Sun 5° up | 35,956 | 18:09 | 5° | 280° (W) |
| Sun 2° up | 36,941 | 18:25 | 2° | 282° (WNW) |
| Sun's centre on the horizon | 37,603 | 18:36 | 0° | 284° (WNW) |
| Upper edge sets | 37,661 | 18:37 | −0.2° | 284° (WNW) |

## See it yourself

1. Add `?at=Mars` to the engine's address, or choose Mars in the [travel list](../reference/interface.md#travel).
2. Choose **Northern plains** in **Go to**. When the clock starts at 0 it is 08:27 there.
3. Mars has no time sliders. Run at 3600× with **]** and watch `broland.sim.time` in the console: 35,956 s takes 10 seconds from 0. Slow to 60× and then 1× before the moment, and press **P** on it.
4. Drag to face west, or point the camera from the console. The last number is the **Altitude** of the flight data, in metres. `broland.sim.look(null)` gives the camera back.

```js
const f = broland.sim.frame(), a = 280 * Math.PI / 180, e = 6 * Math.PI / 180;
const forward = f.north.map((n, i) => Math.cos(e) * (n * Math.cos(a) + f.east[i] * Math.sin(a)) + f.up[i] * Math.sin(e));
broland.sim.look({ position: f.point(0, 0, -4401), forward });
```

## Pictures

![The Sun just above the horizon in a smaller, darker blue glow.](../images/gallery-martian-sunset-2-degrees.webp)
*Clock 36,941 s, the Sun 2° up.*

![A faint blue glow on the horizon after the Sun has gone.](../images/gallery-martian-sunset-horizon.webp)
*Clock 37,603 s, the Sun's centre on the horizon.*

The ground is dark because the exposure is set by the bright sky round the Sun. See [Mars](../reference/mars.md).
