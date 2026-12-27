# Solar system: build plan

How the design in `solar-system.md` is built with several agents at once.

Launch bar: waves 1 to 3, flying from Terra to the Moon and landing. First users: developers who build space games, so the API and its docs come with each wave.

## The one idea that makes it parallel

Today `src/main.ts` makes about 20 systems for one planet. They move into a class `Globe`: everything that belongs to one body, made from a `Body` (its data) and thrown away as a whole. Changing worlds is making a second `Globe` and dropping the first. The Moon's `Globe` has no sea, plants or weather, so it does not pay for them.

The shaders keep the planet's size as a constant, filled in from the `Body` when a `Globe` is made. So nothing gets slower, and the change is mechanical.

## Fixed before anyone starts

`src/bodies/body.ts` has the types `Body`, `Orbit` and `System`, and `home.ts` the data of Terra and Luna. Nobody changes them afterwards without asking. How a system gets its world:

- A class takes `body: Body` right after `device`, or first if it has no device, and keeps it. It replaces a `seed` parameter.
- A function that needs only the radius takes `radius: number`, one that needs more takes `body: Body`, as the first parameter. No module keeps a world, its radius or anything worked out from it in a constant of its own: two worlds exist at once during a flight.
- A shader that needs the radius or gravity has `bodyWgsl(body)` put before it once, and uses `body_RADIUS` and `body_GRAVITY`. No shader has them as numbers.

## Waves

Agents within a wave own different files. A wave is combined, compared with pictures of Terra from before, tried with both games, measured, and shipped before the next one starts.

### Wave 0: clear the way (done)
Smoother trees with 20 slots; docs site merged; tag `v0.1.0`.

### Wave 1: the planet becomes data
| Agent | Work | Files |
|---|---|---|
| Orbits | Ellipses, frames for many bodies, spheres of influence, gravity | new, `src/bodies/` |
| MoonGround | Craters, maria and dust as height and colour, judged by pictures made outside the engine | new, `src/planet/airless.*` |
| Flying, then Data A | Shift 4 times stronger, smoother speed, clear readout; then `Body` instead of `PLANET` | `nav`, `sim`, `studio`, `shell`, `examples` |
| Data B | The same | `planet`, `terrain`, `relief`, `vector`, `rivers`, `roads`, `editor`, `paint` |
| Data C | The same | `sky`, `clouds`, `weather`, `wind`, `precipitation`, `fall`, `lightning`, `ocean`, `plants`, `forest`, `shadows` |

The main agent writes `Globe` and `main.ts`. Shipped when Terra looks the same as before. No other work on the engine during the three Data parts.

### Wave 2: a Moon in the sky
| Agent | Work |
|---|---|
| Balls | Every other body as a lit ball with its phase, from any distance, right behind terrain and clouds |
| Light | Moonlight by phase, eclipses both ways, exposure at night |
| Bodies API | `sim.body`, `sim.bodies`, `sim.gravity`, `sim.convert`, change of body, debug view of equators, poles, spheres and orbits |

### Wave 3: stand on it
| Agent | Work |
|---|---|
| Moon | MoonGround wired into terrain and collision, black sky, hard shadows, low jumps |
| Switch | Two `Globe`s during a flight, loading before arrival, freeing after, no visible change |
| Travel | Targets, names and distances, fly there, hold an orbit |

### Wave 4: worlds as files
| Agent | Work |
|---|---|
| Files | Recipe inside `.planet`, `.system` files, loading on approach |
| Map | The system map in the editor |
| Mars ground (done) | Canyons, volcanoes, caps, dunes, boulders |
| Phobos and Deimos (done) | Their true shape as height above a ball, down along it, craters and grooves |
| Mars air (sky, wind and temperature done) | Dusty sky, blue sunset, wind by the hour and the slopes. Still to do: dust storms, dust devils, ice clouds, frost |

### Wave 5: the rest
Mercury, Venus, then rings and gas giants. A tutorial: fly a rocket from Terra to the Moon.

## Rules for every agent

- Sonnet at low effort; medium only for Data C and Switch. One worktree each, no commits or pushes.
- At most 45 minutes, then a report with what is missing.
- At most three browsers at once, for all agents together. `openAt` in the `broland-test-in-browser` skill waits for a free place, so nobody can forget. Agents test in one go at the end.
- The main agent reads every diff and every picture and combines them on the branch `feat/interplanetary`, which has one pull request. `main` stays as it is until Adam merges. Each wave goes to the private playpen pages when it is done.
- Sailing and bush planes start and play after every wave, on Terra.
- Aim for 1.5 GB of GPU memory at Terra, never above 2.5 GB, and 7 ms a frame.

## Worst risks, and what is done early about them

| Risk | Early answer |
|---|---|
| Making a second `Globe` stalls the picture while shaders compile | Measured in wave 1, as soon as `Globe` exists, by making Terra twice |
| Two worlds do not fit in 2.5 GB | Measured in the same test |
| Terra changes in small ways that nobody notices | 12 fixed views, compared pixel by pixel before and after wave 1 |
| Night gets too bright or too dark with moonlight | Light starts with pictures of today's nights to compare |
