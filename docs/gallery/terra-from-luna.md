# Terra from Luna

From the ground of Luna, Terra hangs almost still in a black sky, about three and a half times as wide as Luna looks from Terra.

![A small blue and white planet in a black starry sky above grey cratered ground.](../images/gallery-terra-from-luna.webp)
*Clock 1,569,600 s. Terra is 24° up and 90 % lit.*

## When

The spot is Luna's start, 34.08° N, 58.76° E. Luna keeps one side to Terra, so the spot decides where Terra stands: here it stays in the west and only sways a little. The clock decides its phase and how the ground is lit. Luna's day is 2,360,592 s long, so the year has 13.

| What | Clock, s | Day | Time of day | Terra's height | Direction | Disc lit | Terra across | Sun's height |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| The clock's start on Luna | 21,600 | 1 | 16:07 | 25.2° | 251° (WSW) | 0 % | 2.01° | 23° |
| Morning, waning gibbous, pictured | 1,569,600 | 2 | 06:40 | 24.1° | 260° (W) | 90 % | 1.84° | 8° |
| Later, pictured | 1,749,600 | 2 | 08:22 | 24.0° | 261° (W) | 75 % | 1.89° | 28° |

## See it yourself

1. Add `?at=Luna` to the engine's address. The camera stands at the spot and the clock is at 21,600 s, when Terra's night side faces you.
2. Luna has no time sliders. Run at 3600× with **]** and watch `broland.sim.time` in the console: 1,569,600 s takes about 7 minutes. Slow down before the moment and press **P** on it.
3. Drag to face west and look up, or point the camera from the console. The last number is the **Altitude** of the flight data, in metres. `broland.sim.look(null)` gives the camera back.

```js
const f = broland.sim.frame(), a = 260 * Math.PI / 180, e = 12 * Math.PI / 180;
const forward = f.north.map((n, i) => Math.cos(e) * (n * Math.cos(a) + f.east[i] * Math.sin(a)) + f.up[i] * Math.sin(e));
broland.sim.look({ position: f.point(0, 0, -1497.5), forward });
```

Travelling to Luna from Terra keeps the clock, but the camera arrives at another place.

## Pictures

![A gibbous Terra with blue seas, green and brown land and white cloud.](../images/gallery-terra-from-luna-enlarged.webp)
*Clock 1,749,600 s, 75 % lit. Taken with the field of view narrowed to 12°, which the interface cannot do.*
