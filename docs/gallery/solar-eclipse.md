# Solar eclipse

Luna covers the Sun for a little under four minutes. The sky turns dark, stars come out, the corona shows round a black disc, and Luna's shadow lies on Terra.

![Terra from space with a dark round shadow near the middle of the disc.](../images/gallery-terra-eclipse-shadow.webp)
*Luna's shadow on Terra from 20,000 km above 5.818° N, 36.010° E, during the eclipse, at about clock 47,243,160 s.*

## When

The spot is 5.818° N, 36.010° E, seen from 14 km up. All moments are on day 183 of 365. Directions are clockwise from north.

| What | Clock, s | Time of day | Sun's height | Direction | Sun covered |
| --- | --- | --- | --- | --- | --- |
| First contact | 47,238,385 | 08:15 | 33.5° | 93° (E) | 0 % |
| Before totality, pictured | 47,240,761 | 08:54 | 43.3° | 95° (E) | 42 % |
| Totality begins | 47,243,055 | 09:32 | 52.7° | 97° (E) | 100 % |
| Middle | 47,243,161 | 09:34 | 53.2° | 97° (E) | 100 % |
| Totality ends | 47,243,268 | 09:36 | 53.6° | 97° (E) | 100 % |
| After totality, pictured | 47,245,561 | 10:14 | 63.0° | 101° (E) | 46 % |
| Last contact | 47,248,573 | 11:04 | 75.0° | 111° (E) | 0 % |

The Sun is 0.53° across and Luna 0.56°. **Go to** sets 47,243,160 s, one second before the middle. At sea level under the same spot the middle is at 47,243,173 s.

These times are the same for everybody. The orbits are fixed data (`src/bodies/home.ts`), and where each body is depends only on the clock.

## See it yourself

1. Choose **Solar eclipse** in the [Go to](../reference/interface.md#go-to) menu on Terra. It sets the clock and puts the camera 14 km up, looking at the Sun.
2. Press **P** to pause.
3. For another moment, open **Edit world (V)**, then **Sky**, and move **Time of day**. It moves in whole minutes from where the clock stands, so from 47,243,160 s it comes within 30 s of any moment in the table. For the exact second, set a time just before it, run at 1× and press **P** when `broland.sim.time` in the console reaches it.
4. Drag to turn towards the Sun, or point the camera from the console. `broland.sim.look(null)` gives it back.

```js
const look = (azimuth, height, altitude) => {
  const f = broland.sim.frame(), a = azimuth * Math.PI / 180, e = height * Math.PI / 180;
  const forward = f.north.map((n, i) => Math.cos(e) * (n * Math.cos(a) + f.east[i] * Math.sin(a)) + f.up[i] * Math.sin(e));
  broland.sim.look({ position: f.point(0, 0, altitude), forward });
};
look(97, 53, 14000); // the middle of totality
```

For the view from space, set the clock with **Go to**, pause, then run:

```js
const f = broland.sim.frame({ lat: 5.818, lon: 36.01 }), d = 89.9 * Math.PI / 180;
const forward = f.north.map((n, i) => n * Math.cos(d) - f.up[i] * Math.sin(d));
broland.sim.look({ position: f.point(0, 0, 20_000_000), forward });
```

## Pictures

![The same shadow and planet, enlarged.](../images/gallery-terra-eclipse-shadow-close.webp)
*The middle of the picture above, enlarged two times.*

![A thick crescent Sun.](../images/gallery-solar-eclipse-before-close.webp)
*Clock 47,240,761 s, 42 % covered. The middle of the picture, enlarged: the disc is small.*

![A black disc ringed by a white corona.](../images/gallery-solar-eclipse-totality-close.webp)
*Clock 47,243,161 s, the middle of totality. The middle of the picture, enlarged.*

![A crescent Sun curved the other way.](../images/gallery-solar-eclipse-after-close.webp)
*Clock 47,245,561 s, 46 % covered. The middle of the picture, enlarged.*

![A dark starry sky over a reddish horizon, with the eclipsed Sun high up.](../images/gallery-solar-eclipse-totality.webp)
*Clock 47,243,161 s, the wide view from 14 km.*

![A blue sky over clouds, with a partly covered Sun at the top.](../images/gallery-solar-eclipse-before.webp)
*Clock 47,240,761 s, the wide view before totality.*
