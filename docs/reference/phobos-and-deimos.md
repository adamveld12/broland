# Phobos and Deimos

Mars's two moons are too small to be round. Each is a smooth ellipsoid with craters, dust and, on Phobos, grooves, and down follows its shape. They have no air. The data is in `src/bodies/mars-moons.ts`, the shape in `src/bodies/shape.ts` and the ground in `src/planet/moonlet.ts` and `moonlet.wgsl`.

![A long grey moon with one crater nearly as wide as itself, and many smaller ones.](../images/phobos-whole.webp)
*Phobos from 10 km up, with Stickney.*

To start there, add `?at=Phobos` or `?at=Deimos` to the engine's address. From elsewhere, choose them in the [travel list](interface.md#travel). The [Go to](interface.md#go-to) menu then has places on each.

## What they are

| | Phobos | Deimos |
| --- | --- | --- |
| Half axes | 13.0 × 11.4 × 9.1 km | 8.04 × 5.89 × 5.11 km |
| Mean radius | 11.08 km | 6.2 km |
| Mass | 1.062 × 10¹⁶ kg | 1.44 × 10¹⁵ kg |
| Gravity at the mean radius | 0.0058 m/s² | 0.0025 m/s² |
| Orbit | 9,375 km, once in 7.66 h | 23,457 km, once in 30.3 h |
| Mars in its sky | 43° across | 17° across |

Both circle over Mars's equator, 1.1° and 1.8° off it, and keep the long end towards Mars, which therefore never moves in their sky. Orbits, masses and mean radii are JPL's.

| Feature | Where |
| --- | --- |
| Stickney, 9 km across and 1.2 km deep | Phobos, 49° west of the point under Mars, on the side that flies ahead |
| Sixteen more named craters, 1.5 to 5.5 km across | Phobos, where the IAU has them |
| Grooves, 110 to 220 m wide and up to 14 km long | Phobos, in seven sets that run out from Stickney |
| Paler, bluer ground, up to 1.4 times as bright | Phobos, on Stickney's north-eastern rim. The rest is slightly red |
| A hollow, 9 km across | Deimos, near the south pole |
| Voltaire and Swift | Deimos. Dust has filled its craters by half and smoothed the ground |

![Mars, far larger than the Moon in our sky, over the dark rim of a crater.](../images/phobos-mars.webp)
*From the rim of Stickney.*

## Shape

`body.axes` holds the three half axes. The ground is still a height above the ball of `body.radius`, so nothing can overhang, and heights run from about −2.7 to 2.1 km on Phobos. `levelHeight(body, dir)` is the height of the smooth ellipsoid above that ball: what counts as level.

**Down.** On the ground, up is at right angles to the ellipsoid; it leans up to 20° from the way out of the centre on Phobos and 25° on Deimos. At distance $r$ from the centre, above the ellipsoid's own distance $r_0$ in that direction, `upAt` gives

$$\text{up} \propto \left(\frac{x}{a^2 + k},\ \frac{y}{b^2 + k},\ \frac{z}{c^2 + k}\right),\quad k = r^2 - r_0^2$$

So it turns smoothly to the way from the centre: at 10 radii it is within half a degree. Walking, the camera, landing, the start point and `sim.gravity` all use it. A body without `axes` is a ball, and up is away from its centre.

**From afar** the moon's [ball](sky-and-atmosphere.md) is followed along each ray to the same ground, from a map of 384 texels a side, so its outline has the craters too.

## Walking

A walker is held to the ground: bumps and edges do not throw them off. A jump leaves at the speed that brings them back after two minutes: 10 m high on Phobos, 5 m on Deimos. F, below 50 m, takes a flyer down at 5 m/s or more, as falling alone would take minutes.

## For simulators

`sim.gravity` gives the real pull: the moon's own, $GM/r^2$ straight down, with the tide of Mars, which leans it by up to 9° on Phobos. The centrifugal part is left to you, as [everywhere](simulator-api.md#other-bodies), and is not small there: 0.0007 m/s² at the long end. `sim.frame` gives level axes. `sim.body.axes` is undefined on round worlds.

A `height`, and `ground` in a sample, are above the ball of `sim.body.radius`, not above level ground.

## Change it

`Body.moonlet` lists the great craters, sets of grooves, the paler patch, how deep the dust is and the colours. Smaller craters, stones and roughness come from `body.seed`, as on [other airless worlds](airless-worlds.md); noise and craters larger than the body are left out.

## Cost

Measured at 1920 × 1080 with another copy of the engine open: 1.4 to 2.7 ms of GPU time a frame on the rim of Stickney once its ground had loaded, up to 9 ms in single frames before that, and 520 MiB of GPU memory. On the way between Mars and a moon, with both loaded, it was 1,051 MiB.

## Limits

- Craters and stones are laid out on the ball, so they are up to a sixth wider at the long ends and narrower at the poles.
- Every orbit you hold is about the centre and undisturbed. Real ones so low do not last: Mars pulls harder.
- The world editor is for Terra only.
