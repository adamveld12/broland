# Solar system: design

Status: agreed, being built in the order of [the build plan](build-plan.md).

## What you will be able to do

- Stand on Terra at night by moonlight, see an eclipse, pick the Moon from a list, press a key and land on it.
- Jump high and slowly there, with a black sky at noon and Terra hanging above.
- Go on to Mars and its moons, Mercury and Venus, all at true size and distance, each with its own weather.
- Open a `.system` file with worlds of your own, or make one on a map in the editor.
- Build a game that flies its own spacecraft from the masses and orbits that the API gives.

## Decisions

| Topic | Decision |
|---|---|
| Motion | Fixed ellipses from the clock. Any date at once; bodies do not pull on each other |
| Moon effects | Moonlight by phase, eclipses. No tides |
| Speed | Stays automatic by distance; smoother, clearly shown, Shift 4 times stronger than now |
| Travel | Pick a target and fly there, names and distances on screen, hold an orbit |
| Reach | Out of the system until it is one star. Other stars are a backdrop |
| Weather | Follows from a planet's air, not from a list of kinds |
| Order | Moon, Mars with Phobos and Deimos, Mercury, Venus |
| Later | Real Earth and other real maps, belts, comets, several stars |

## How it works

**One world in full detail at a time.** Terrain, plants, water and weather exist for the body you are at. All others are drawn as lit balls with their own colours, air and rings. The change happens far away, where both look like balls, so it cannot be seen. Memory is aimed at 1.5 GB, about what Terra takes today. Terra is the most demanding world, because of its plants, sea and weather: every other world must take less, and does not load what it lacks. The balls share a small fixed amount. Only during a flight between two worlds may it rise, never above 2.5 GB, so that the ground is ready before you arrive; the world you left is then trimmed, if it is of the same family, or freed.

**A planet's family stays ready.** A family is a planet and its moons: one to three bodies. While the camera is within the planet's reach, a world of the family that you have left is kept, trimmed, so that going back is fast. The first arrival still costs the full time; only returns are faster.

| Kept | Freed, and made again on return |
|---|---|
| Compiled pipelines | Fine terrain tiles |
| The state of the cloud field | Plants and their maps |
| River, road and other vector data | Shadow maps |
| Height fields and paint on the CPU | Weather textures |
| Edits, so nothing is saved and restored inside the family | |

The shown world, a world being loaded and the trimmed worlds must together stay under 2.5 GB. If they do not fit, a trimmed world is dropped first, the one left longest ago, and whole: its edits are saved, and the next visit costs as much as the first. All trimmed worlds are freed, with their edits saved, when the camera leaves the planet's reach.

**Where a body takes over.** At the edge of its sphere of influence, or at 10 radii if that is further. The second rule is needed: the sphere of influence of Phobos is about 7 km, less than its own radius of 11 km.

**The planet becomes data.** Radius, day, tilt, year, gravity and seed are constants today, used about 210 times in 61 files, and gravity is written as 9.81 in the sea's code. They move into one `Body` that each system is given. This is the largest and dullest part, and Terra must look exactly the same after it.

**One main light.** By night the moon takes over the sun's place as the light that casts shadows, with a fade at dusk. An eclipse is worked out from the overlap of two discs, also from the ground's point of view, so the shadow's spot can be seen moving over the planet.

## Files

A `.planet` file gets a readable part, the recipe, beside the edits it holds now:

```json
{ "name": "Luna", "seed": 7, "radius": 1737400, "mass": 7.342e22,
  "day": 2360592, "tilt": 0.0269, "sea": null, "air": null,
  "land": [{ "type": "craters", "largest": 250000, "amount": 0.8 }, { "type": "maria", "share": 0.17 }],
  "ground": { "colour": "#8a8783", "dust": 1 } }
```

A `.system` file names the star, the bodies, their orbits and their files, by address relative to itself:

```json
{ "name": "Home", "star": { "radius": 6.96e8, "temperature": 5772 },
  "bodies": [
    { "name": "Terra", "planet": "terra.planet", "orbit": { "axis": 1.496e11, "eccentricity": 0.0167 } },
    { "name": "Luna", "planet": "luna.planet", "parent": "Terra", "orbit": { "axis": 3.844e8, "eccentricity": 0.0549, "inclination": 0.0898 } } ] }
```

A world saved before this has no recipe and gets Terra's. Nothing is converted.

## For games

Everything that `sim` has now answers for the body you are at. New:

| Call | Gives |
|---|---|
| `sim.body` | The body you are at: name, `radius`, `mass`, `sphereOfInfluence`, day, parent |
| `sim.bodies` | All of them, the star too |
| `body.at(time)` | Its position and velocity at any moment, for planning a transfer |
| `sim.gravity(point)` | The pull there in m/s², from the masses of all bodies |
| `sim.convert(position, velocity, from, to)` | The same craft as seen from another body |
| `step.body`, `step.bodyChanged` | Told once at a change, with the old body, so a craft keeps its speed |

Points may name a body: `{ lat, lon, height, body: "Luna" }`. Ground, water and weather can only be sampled at the body you are at; another body gives orbit and gravity only.

**The sailing and bush plane games stay on Terra and must work after every step.** Both write the planet's radius as a number today; they will ask `sim.body` instead. Before work starts, today's engine is tagged `v0.1.0`, so pages that import it are not affected at all.

The debug view shows equators, poles, spheres of influence and orbits.

## Weather elsewhere

A planet's air is its pressure, gases and temperature. From them follow the sky's colour, wind strength, what condenses and what falls.

| World | You see |
|---|---|
| Mars | Dust storms up to the whole planet, dust devils, blue sunsets, polar caps, thin ice clouds, frost in the morning |
| Venus | Unbroken cloud, orange haze, rain that dries up before the ground, lightning |
| Moon, Mercury | Black sky by day, hard shadows, no wind |

Today's weather code is tuned to Terra by hand. Dust and Venus's cloud need new parts, not only new numbers.

## Order of work

Each step is shipped by itself. Sizes are guesses from the work so far.

| Step | Result | Lines | Tokens |
|---|---|---|---|
| 1. Flying | Shift 4 times stronger, smoother speed, clear readout | 200 | 1 M |
| 2. The planet as data | Terra looks the same; gravity from its mass; `sim.body`, `sim.gravity` | 1,200 | 5 M |
| 3. Several bodies | The Moon as a ball in the sky, phases, moonlight, eclipses, debug view, change of body | 1,500 | 6 M |
| 4. Landing on the Moon | Craters, maria, dust, black sky, low jumps | 1,200 | 6 M |
| 5. Travel | Targets, names, fly there, hold an orbit | 600 | 3 M |
| 6. Files and editor | Recipe in `.planet`, `.system` files, the system map | 1,500 | 6 M |
| 7. Mars, Phobos, Deimos | Canyons, volcanoes, caps, dust | 1,800 | 9 M |
| 8. Mercury, Venus | | 900 | 5 M |
| 9. Rings and gas giants | | 900 | 4 M |

## Limits

| | Aim | Never above |
|---|---|---|
| GPU time a frame | | 7 ms |
| GPU memory at Terra | 1.5 GB | 2.5 GB |
| GPU memory at any other world | less than Terra | 2.5 GB |
| GPU memory between two worlds | as little as hides the loading | 2.5 GB |
| GPU memory with a family kept ready: shown, loading and trimmed worlds together | as little as makes a return fast | 2.5 GB |

Each step is measured against these before it ships. A step that adds to Terra's memory says how much and why.

## Before step 1

Distant trees are grainy: each pixel of theirs is drawn or not by a noise pattern, from one sample. That is fixed first, as it touches how everything is drawn. The maps of the trees are not made coarser to save memory.

## Risks

- **Several worlds at once** must fit in the limit. If they do not, a trimmed world is dropped first; then, in flight, the one you are leaving.
- **Step 2 touches almost everything.** It is done alone, with no other work beside it, and pictures of Terra before and after are compared.
- **Depth and precision** beyond the planet: positions are 64-bit already, but the balls need care so that they do not flicker behind the terrain.
- **Night by moonlight** changes the look of every night, and may need the exposure tuned again.
- **Phobos and Deimos are not round.** Their ground is height above a ball, with relief of a fifth of the radius, and down follows a smooth ellipsoid.

## Open questions

To be measured before the family is kept ready:

- How much GPU and CPU memory does each trimmed world take? A live Terra takes 1298 MiB of GPU memory with nothing freed.
- How fast is a return? From Luna to Terra, terrain is in after about 1.3 s, clouds settle about 6.8 s after arrival, and at 3 km up, rivers and other vectors about 24 s after. Which of these waits does keeping the data remove?
- What must be made again for the freed parts, and can it be done before the ground is seen?
- The clock runs on while a world is trimmed. Is its cloud field still right on return, or must it be brought forward?
