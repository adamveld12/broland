# Navigation

The camera: flying from a metre above the ground to the stars, walking and swimming, following the sun, planet or start, and collision. The code is in `src/nav/`; `Navigator` in `src/nav/index.ts` is its interface.

![A view from eye height while walking, with the flight data showing Walking](../images/nav-walking.webp)

*Walking.*

## What it does

The game starts walking, at a gentle, sunlit, mild and moist place on land. On Terra it starts in the morning, at 324,600 s, in a glade, looking up at Luna with the sun behind; on Phobos and Deimos it faces Mars, elsewhere 60° from the sun. The vertical field of view is 60°.

On a body that is not round, up is at right angles to its smooth shape, not away from its centre: see [Phobos and Deimos](phobos-and-deimos.md#shape).

### Looking

Click the view to capture the mouse, or drag. In edit mode, drag with the right button, or with the left where the tool takes no hold ([Editor](editor.md)). A pixel of mouse travel is 0.002 rad.

Near the ground the planet's vertical rules: the view levels itself and pitch stops at 1.55 rad (89°). This is full below 2 km above the ground and fades to nothing at 50 km, where the camera turns freely.

### Flying

| Input | Action |
|---|---|
| W, S | Forward, back along the view |
| A, D | Left, right |
| Space, C | Up, down: away from the planet near the ground, the camera's up in space |
| Q, E | Roll, 1.5 rad/s |
| Shift | Boost |
| Wheel | Speed multiplier, 0.001 to 4, starts at 1 |

Speed follows the distance to the nearest surface, the ground or the sun. The ground it is measured from moves smoothly (time constant 0.5 s), so a ridge passing below does not jerk the speed:

$$v = \text{distance} \times \begin{cases} \min(1,\; 0.25\,m) & \\ 4 \min(1,\; m) & \text{with Shift} \end{cases}$$

per second, where $m$ is the wheel multiplier. So by default you close a quarter of the height each second, and with Shift four times the height. Low down that would be a crawl, so from 10 m above the ground the speed is at least $50\,m$ m/s, and $300\,m$ m/s with Shift: up to 200 m and 75 m those are what counts. Below 10 m this fades out, to nothing at 2 m, for lift-off and landing; turn the wheel down to move with care anywhere. On a small moon it is at most a hundredth of the radius a second, six times that with Shift. The least speed of all is 2 m/s, lower if $m < 1$; the most is 100 times the speed of light; Shift raises both four times. Shift and the wheel take effect with a time constant of 0.3 s, and velocity approaches the target with one of 0.2 s. There is no gravity and no inertia beyond that.

The **Speed** readout is in m/s below 100 m/s, in km/h below 1 km/s and in km/s above, and says "Shift" while the key is held.

Space on a button or folding-card title that the keyboard has reached presses it instead of moving. A mouse click leaves no such focus.

F switches to walking. It works only in the surface frame, less than 50 m above the ground; the player then falls.

### Walking and swimming

| | Value |
|---|---|
| Eye height | 1.8 m |
| Walk, run (Shift) | 5, 10 m/s |
| Jump speed (Space) | 4.5 m/s, or less where that would keep you up for more than two minutes |
| Gravity | the body's own: 9.81 m/s² on Terra |
| Wading | slows walking, up to 60% at 1.2 m depth |
| Swimming starts, ends | deeper than 1.2 m, shallower than 1.1 m |
| Swim, fast swim (Shift) | 2, 3.5 m/s |

- Walking follows the ground downhill unless it drops faster than about 1.5 m per metre; then you fall. On a moon that is not round you never fall, but for a jump. No slope is too steep to walk up.
- Afloat, the eye rides 0.5 m above the waves and never closer than 0.25 m.
- In slow flight near the sea the camera rises and falls with the waves: wholly up to 6 m above them, not at all from 14 m or from 50 m/s.
- Rivers and lakes are water. Where their ice is thick enough to carry you it is ground. The sea does not freeze.
- F switches back to flying at any height.

### Following

While flying, 1 follows the sun, 2 the planet and 3 the start point. The view turns to the target in 0.8 s and stays on it. The same key, or more than about 6 px of mouse movement, stops it.

W moves along a route to the target and S back. A, D, Space and C still work.

| Target | Route |
|---|---|
| Sun | Climbs, goes round the planet if it hides the sun, and stops three sun radii from its centre |
| Planet | Straight towards or away, to three planet radii from the centre |
| Start | Around the planet and over terrain, ending 12 m beside and 6 m above the start |

### Collision

The camera cannot pass through:

- the terrain, the sea's waves, rivers and lakes: it stays 1 m above, and slides along;
- the sun: it stops 1 km above its surface.

It passes through trees, plants, guardrails and clouds. A camera taken with `sim.look` has no collision at all.

### Frames of reference

The coordinate frame follows the altitude. The readout shows it.

| Frame | Meaning | Entered |
|---|---|---|
| Surface | centred on the planet, turns with it | below 90 km |
| Planet | centred on the planet, does not turn | above 110 km; or back from the star system inside 98% of the sphere of influence |
| Star system | centred on the sun | beyond 102% of the sphere of influence, 924,000 km |

The thresholds differ on the way up and down so that hovering does not switch back and forth.

### Terra and time

| | Value |
|---|---|
| Radius | 6,360 km |
| Day | 86,400 s |
| Year | 365.25 days |
| Axial tilt | 0.409 rad |
| Orbit | circle of 1 AU, counter-clockwise seen from north |

The planet turns eastward. Setting the time of day or the season moves the clock: near the planet the camera stays over the same ground; in the star system it stays put relative to the line from the sun to the planet.

### Simulators

`sim.look(pose)` lets a simulator take the camera: `pose` is `{ position, forward, up? }`, set on each step. While it is taken, the movement keys, the mouse, F, the follow keys and the places menu do not move the camera. `sim.look(null)` gives it back, at rest and flying. See [Simulator API](simulator-api.md#camera).

## How it works

`Navigator.update(dtReal, timeScale)` runs once a frame with `dt` capped at 0.1 s:

1. Advance the wave filter (`src/nav/water.ts`) and the two clocks.
2. While a simulator holds the camera (`hold`), move it to the given pose and skip the rest. Otherwise handle F and the follow keys.
3. Walking: look, then `walk`. Flying: `fly`, then switch frames, then turn towards a followed target.
4. Publish the `ViewState`: position in all three frames, orientation and sun direction in surface axes, speed and altitudes.

Positions are 64-bit, in the axes of the active frame. Conversions between frames (`src/nav/frames.ts`) are functions of time only.

**Flight collision** (`sweepPlanet`, `src/nav/collide.ts`). The move is marched from the old to the new position, with steps of half the current clearance and at least 0.5 m, only inside the shell that terrain can reach. A hit is refined by 40 bisections. The rest of the move slides along the surface, at most 50 m. Both ends are taken relative to the planet at their own times, so its own motion is swept too.

**Waves.** The camera knows one wave height, at its own position, read back from the GPU a few frames late. Below 10 m/s flight clears that height; by 50 m/s it clears the highest possible wave. A swimmer's eye follows the height, extrapolated 0.1 s, on a critically damped spring (stiffness 12). Altitude and speed limits use an 8 s mean.

**Walking.** Horizontal velocity approaches the input with a time constant of 0.1 s; vertical velocity takes gravity. The floor is the higher of standing (ground + eye height) and floating, blended over 0.2 m. View and velocity are carried around the planet's curve each step.

**Route to the start** (`src/nav/follow.ts`). The kept height shrinks with the remaining ground distance, so a long way round is flown high. Terrain is sampled at geometrically growing distances up to 60 km, and the climb angle is raised to clear it.

**Start point** (`src/nav/spawn.ts`). A fixed search over up to 40,000 directions for land 20 to 1500 m high, slope under 0.15, sun moderately high, temperature 10 to 24 °C and moisture above 0.55.

## Interfaces

| Member of `Navigator` | Meaning |
|---|---|
| `view` | The `ViewState` (`src/contracts.ts`), rewritten in place each update |
| `update(dtReal, timeScale)` | One step; seconds |
| `goTo({ lat, lon } \| null)` | Stand at a place in degrees, or at the start |
| `hold(pose \| null)` | Used by `sim.look`: take the camera, or give it back |
| `localTime`, `setLocalTime(hours)` | Solar time below the camera, hours |
| `dayOfYear`, `setDayOfYear(day)` | 0 to 364 |
| `saveState()`, `loadState(state)` | `CameraState`: frame, position (m), orientation, walking, time, weather time (s). `loadState` throws on bad data |
| `reset()` | The time and view the game started with on Terra; else time zero at the start point |
| `face(forward)` | Look along a direction in surface axes, head upright |
| `keepStart()`, `atStart` | Keep the present state for `reset`; whether the camera stands there |
| `jumps` | Counts clock changes |
| `swimming` | Afloat |
| `pointerLook` | False lets the editor own the left button |
| `setWater(waveHeight, maxWave)` | Call before `update` |
| `iceAt` | Set to the rivers' ice function |

The constructor takes the canvas, a `HeightField` and a filter for the start point. `HeightField.heightAt(dir)` is metres above sea level for a unit direction; `waterAt` is optional.

Surface axes: centred on the planet, turning with it, z through the north pole. Longitude zero is +x.

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 1 | m | Clearance above ground and water | `src/nav/collide.ts` |
| 2 | m/s | Least flight speed, on the ground | `src/nav/index.ts` |
| 50, 300 | m/s | Least flight speed from 10 m up, without and with Shift | `src/nav/index.ts` |
| 100 c | | Greatest flight speed | `src/nav/index.ts` |
| 20 | m/s | Least speed along a followed route | `src/nav/index.ts` |
| 0.2, 0.1 | s | Flight and walking acceleration times | `src/nav/index.ts` |
| 50 | m | Walking allowed below this height | `src/nav/index.ts` |
| 2, 50 | km | View levels fully, not at all | `src/nav/index.ts` |
| 90, 110 | km | Surface frame entry and exit | `src/nav/index.ts` |

## Cost

Not measured.

## Limits

- Free flight has no gravity, drag or orbits. Simulators bring their own physics.
- Nothing but terrain, water and the sun is solid.
- No touch or gamepad input.
