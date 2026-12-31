# Simulator API

`window.broland.sim` gives the world at points you name (water, ground, surface, wind and air) and lets a simulator take the camera. `window.broland.scene` lets it [draw its own things](#drawing-into-the-scene), and `window.broland.towns` [makes towns](#towns). The engine has no vehicle, physics or controls; those are yours. The code is in `src/sim/index.ts`, `src/sim/surface.ts`, `src/scene.ts` and `src/towns/api.ts`.

![The result of await broland.sim.read() shown in a box over the view of the world](../images/sim-console.webp)
*The result of `await broland.sim.read()`, shown over the view.*

Try it in the browser console:

```js
await broland.sim.read()
```

Tasks: [fly between worlds](../how-to/fly-between-worlds.md), [look up the weather](../how-to/look-up-weather.md), [sample the ground](../how-to/sample-the-ground.md), [float a boat](../how-to/float-a-boat.md). Lessons: [drive a car](../tutorials/drive-a-car.md), [fly an airplane](../tutorials/fly-an-airplane.md), [build an offroad game](../tutorials/offroad-game.md).

## What it does

### Calls

| Call | Result |
|---|---|
| `sim.onStep((step) => ...)` | Calls you once a frame. Returns a function that stops it. A listener that throws is removed and the error is logged. |
| `sim.probe()` | A set of points. `probe.sample(points)` returns one `Sample` for each. `probe.close()` frees it. |
| `sim.read(points?)` | Samples once, as a promise. Without points it samples at sea level under the camera. It waits at most 60 steps for the water to be read. |
| `sim.trees(at, radius)` | The trees whose trunk comes within `radius` metres of `at`, measured along the ground: `{ point, trunk, height }` each, with `point` at the foot and `trunk` the radius in metres. These are the trees as drawn (see [plants](plants.md#asking-for-trees)). |
| `sim.cityBuildings(at, radius)` | The buildings whose walls come within `radius` metres of `at`, measured along the ground: `{ point, along, width, depth, height }` each (see [cities](cities.md#asking-for-buildings)). |
| `sim.rails(at, radius)` | The guardrails within `radius` metres of `at`, measured along the ground, bridges' included: straight pieces of about 2 m as `{ a, b, height }`, with `a` and `b` at the foot on the face towards the road and `height` in metres to the top of the beam. These are the rails as drawn: they are built within about 500 m of the camera, a little after its roads, and not while a road is being edited. |
| `sim.collision` | [Town areas, nearby building bounds, and sphere contacts and sweeps](#structure-collision). Works away from the camera too. |
| `sim.press(from, to, width, load)` | Presses a tyre or runner track into soft ground. See [ruts](#ruts). |
| `sim.frame(at?)` | East, north and up at a place, or at sea level under the camera. |
| `sim.body` | The body you are at: `name`, `radius` of sea level in metres, `mass`, `day` and so on ([other bodies](#other-bodies)). Take the radius from here, not from a number of your own. |
| `sim.bodies`, `sim.time`, `sim.gravity(point)`, `sim.convert(position, velocity, from, to)` | [Other bodies](#other-bodies), gravity and changing axes. |
| `sim.look(pose)` | Takes the camera. `sim.look(null)` gives it back. |
| `sim.hull(shape)` | Puts a hull in the water, with a wake; the water stays out of it. `lift()` takes it out, leaving its wake to fade. See [make waves](../how-to/make-waves.md). |
| `sim.splash(position, { radius, height })` | Sends out rings of waves. See [make waves](../how-to/make-waves.md). |
| `sim.sea` | The sea state around the camera, or `null`. |

Call `probe.sample` every step and keep each index for the same point. The array and its objects are rewritten by the next call. All probes together hold at most 128 points; more throws an error. Sampling a closed probe throws.

### Units and axes

SI units. A `Point` is `[x, y, z]` in metres from the centre of the body you are at, in its surface axes (they turn with it, z along the spin axis), or `{ lat, lon, height }` in degrees and metres. Heights are metres above sea level, or above `radius` where there is no sea. All vectors are in these surface axes. Terra's radius is 6,360 km.

A frame has `origin`, `east`, `north` and `up`. `frame.point(east, north, up)` is the position that many metres from the origin along the tangent plane, and `frame.local(vector)` turns a vector into `[east, north, up]`. The tangent plane leaves the planet's curve: a point 1 km from the origin is 8 cm higher above the sea than `up` says, and one 10 km away 8 m higher. Make a new frame as you travel.

### Other bodies

| Member | Meaning |
|---|---|
| `sim.body` | The body you are at. Every other call answers for it. |
| `sim.bodies` | All of them, the star first. |
| `body.name`, `radius`, `mass` | m and kg. |
| `body.sphereOfInfluence` | Radius within which its pull rules a craft's motion, m. `Infinity` for the star. |
| `body.axes` | Half its length along x, y and z in metres, if it is not round: [Phobos and Deimos](phobos-and-deimos.md#shape). |
| `body.day` | One turn about its axis as it is drawn, s. Undefined for the star, whose turn is not modelled. |
| `body.parent` | What it goes round; undefined for the star. |
| `body.at(time)` | `{ position, velocity }` of its centre in the system's axes: the star at the origin, x-y the plane of the orbits, not turning. Any time, past or future. |
| `sim.time` | Seconds of the clock that moves the bodies, also `step.time`. The time buttons speed it up and the clock sliders set it. |
| `sim.gravity(point, time?)` | m/s² felt at the point, in the surface axes of the current body. |
| `sim.convert(position, velocity, from, to, time?)` | `{ position, velocity }` in the surface axes of `to`. `from` and `to` are bodies or their names; the star (`"Sun"`) means the system's axes. A velocity is relative to its own axes, so one at rest on the ground stays 0 only there. |
| `step.body`, `step.bodyChanged` | The current body, and in the one step of a change the old one, otherwise undefined. |

`time` is `sim.time` if left out.

A point may name a body, `{ lat, lon, height, body: "Luna" }`. Only `sim.gravity` answers for a body you are not at. Ground, water, weather, `frame`, `trees`, `press`, hulls, splashes and `look` throw.

**At a change of body** the axes of all points and vectors become the new body's. Take each craft across, then carry on: `sim.convert(position, velocity, step.bodyChanged, step.body)`. `jumped` is not set for the change itself. The engine changes worlds with the camera: see [fly between worlds](../how-to/fly-between-worlds.md#what-the-engine-does-on-the-way).

**Gravity and the turning axes.** The bodies move on fixed ellipses. `gravity` is the pull of the star and every body, a moon that is not round pulling at right angles to its shape, less what the centre of the current body falls by along its ellipse, so it is what moves a craft relative to that body. The surface axes also turn, at `w = 2π / sim.body.day` about z, so a craft that you move in them also feels Coriolis and centrifugal acceleration, which `gravity` leaves out:

```js
let position = sim.frame({ lat: 0, lon: 0, height: 400_000 }).origin, velocity = [0, 7170, 0];
let time = sim.time;
sim.onStep((step) => {
  while (time < step.time) {
    const h = Math.min(0.1, step.time - time);
    const g = sim.gravity(position, time), w = (2 * Math.PI) / sim.body.day;
    const a = [g[0] + 2 * w * velocity[1] + w * w * position[0], g[1] - 2 * w * velocity[0] + w * w * position[1], g[2]];
    velocity = velocity.map((v, i) => v + a[i] * h);
    position = position.map((p, i) => p + velocity[i] * h);
    time += h;
  }
});
```

This simple step is good for minutes to hours near a body. Far from it the turning axes sweep at many km/s: use a fourth-order step, as [fly between worlds](../how-to/fly-between-worlds.md) does.

### Samples

| Field | Meaning |
|---|---|
| `ready` | False until the sea at this point has been read, a few steps. Always true on land and on rivers and lakes, which are level until their waves and wakes have been read, a few steps later. |
| `water` | `null` over dry land and while not ready. |
| `water.height` | Height of the surface at the point's horizontal place, m. |
| `water.normal` | Unit normal of the surface. |
| `water.velocity` | Velocity of the water at the surface, m/s. Zero on flowing rivers, but for wakes and splashes on a probe that asks for them. |
| `water.rise` | How fast the surface rises at this fixed place, m/s. |
| `ground` | Height of the ground, river bed, lake bed or sea bed, m. Roads, rivers, lakes, painting and ruts are included. For a point on or above a bridge, or up to 0.8 m below its road, the deck. |
| `track` | How far the ground is pressed down at the point, m. 0 on a bridge deck and where nothing has been pressed. Already taken off `ground`. |
| `soft` | How soft the ground is, 0 to 1: the deepest rut it takes, over 0.25 m. Use it for sinkage drag. |
| `surface` | What the ground is, or what lies on it. See below. |
| `depth` | Still-water depth, m; 0 on land. |
| `ice` | Share of a river or lake under ice here, 0 to 1; 0 elsewhere. The sea does not freeze. |
| `wind` | Velocity of the air at the point, with gusts, m/s. |
| `airDensity`, `pressure`, `temperature` | kg/m³, Pa, K, at the point's height. |
| `humidity` | Relative, 0 to 1. |
| `rain`, `snow` | Falling at the camera: mm of water an hour, and the share of it that is snow. The same for every point. |

`water` leaves out wakes and splashes unless the probe asks: `sim.probe({ wakes: true, except: hull })`. `except` names a hull whose own waves are left out, or it would feel them and shake.

Only `ground`, `surface` and `depth` ignore the point's height. Air and wind are taken at the height you give, so put the point where the air matters.

### Surface

| Field | Meaning |
|---|---|
| `surface.kind` | What a wheel or foot touches: `"water"`, `"ice"`, `"snow"`, `"road"`, `"grass"`, `"dirt"`, `"sand"` or `"rock"`. |
| `surface.under` | The solid layer below snow or water; otherwise the same as `kind`. Never `"water"` or `"snow"`. Under open water it is the bed. |
| `surface.snow` | Depth of snow, m: what has fallen, plus 0.3 on a lasting snow field. |
| `surface.wetness` | 0 dry to 1. 1 on open water. |

[Sample the ground](../how-to/sample-the-ground.md) lists when each kind is reported. In short, in this order:

1. Open water, or ice too thin to carry, is `"water"`.
2. 2.5 cm or more of fresh snow on the level, or a lasting snow field, is `"snow"`. A lasting snow field does not cover a road.
3. Otherwise ice that carries is `"ice"`, a roadway is `"road"`, ground within 2 m of a river or lake is `"sand"` unless it is rock, and the rest is the land's own kind.

Fresh snow and `wetness` are the camera's values, read at the ground below it. Fresh snow is reduced on slopes, to nothing where steeper than about 57°. A lasting snow field has kind `"snow"` and a nominal depth of 0.3 m. Neither kind of snow has height: `ground` is the surface under it, lowered only by ruts.

### Ruts

How to use them: [leave tracks in snow and mud](../how-to/leave-tracks-in-snow-and-mud.md). How they work: [snow and mud tracks in depth](../explanation/tracks-in-depth.md).

```ts
sim.press(from, to, width, load)
```

`from` and `to` are the `Point`s a wheel rolled between, `width` the tyre's in metres, and `load` 0 to 1 of the deepest rut the surface takes. Press each step from where each wheel was to where it is.

| `surface.kind` | Deepest rut | Looks |
|---|---|---|
| `"snow"` | The snow's depth, at most 0.25 m | Compacted, darker |
| `"grass"`, `"dirt"`, muddy | Up to 0.25 m | Dark glossy mud, with water in the deepest |
| `"sand"` | 0.12 m | Smoothed, a little darker |
| `"grass"`, `"dirt"`, dry | 0.03 m | Flattened grass or packed soil |
| `"road"`, `"rock"`, `"ice"`, `"water"` | None | |

Mud comes from rain (`surface.wetness`) and from the land itself: wetland is soft even when dry, rainforest and boreal ground partly. Frozen ground is firm.

- `probe` reports the rut as `track` and takes it off `ground`.
- Snowfall fills ruts in snow: the deepest in 15 minutes of weather time at 2 mm/h of snow, faster in heavier snow.
- Heavy rain smooths the others: the deepest in an hour at 8 mm/h. Rain under 2 mm/h does nothing.
- Otherwise ruts stay until they are 1 km from the camera.
- They are shaded within about 60 m of the camera, and have depth within 30 m. Where that area crosses an edge of the planet's six cube faces, the far side shows none.

On ice, stand on `water.height`, not on `ground`, which is the bed. That holds when `kind` or `under` is `"ice"`.

### Camera

```ts
sim.look({ position, forward, up? })
sim.look(null)
```

| Field | Meaning |
|---|---|
| `position` | A `Point`: the eye. |
| `forward` | Direction of view, surface axes, any length. |
| `up` | Up in the picture. The planet's vertical if left out. If it lies along `forward`, the roll is arbitrary. |

- Call it every step. A pose given in a step is shown in the same frame, with what the step moved. One given elsewhere is shown in the next.
- While taken, the movement keys, the mouse, F and the keys 1 to 3 do not move the camera, and the list of places cannot either. Other keys work as usual. A click on the picture still captures the mouse, and the wheel still changes the flying speed used after you give the camera back.
- Nothing stops a taken camera: it goes through the ground if you put it there. Keep it above.
- `look(null)` leaves the camera where it is, at rest and flying. F stands on the ground again when it is low.
- The engine takes the camera's speed from its movement. Grass is generated below 40 m/s, shrubs below 80 m/s and trees below 600 m/s, as in free flight ([plants](plants.md), [forest](forest.md)).
- The field of view stays 60° from top to bottom.

### Sea state

`sim.sea` is the sea around the camera, on which all the waves rest. It is `null` before the first frame and far above the sea. It holds `windSpeed`, `waveAge`, `fetch`, `significantHeight`, `peakPeriod`, `direction` (towards which the waves travel), `windSea` and up to three `swells`. See [ocean](ocean.md).

### Lightning

`broland.lightning.heard(from, to, at)` lists the flashes within about 80 km of the camera between two moments of weather time (`step.weatherTime`), as heard at the position `at`: `time`, `position`, `strength` from 0 to 1, `ground` (true for a strike), `seed`, `distance` in metres and `delay`, the real seconds until the thunder arrives. The same moments give the same flashes while the camera stays near. See [lightning](lightning.md).

### Time

| `Step` field | Meaning |
|---|---|
| `dt` | Seconds the waves advanced: real time, at most 0.1, and 0 while paused. Integrate a vehicle's motion with it. |
| `time`, `body`, `bodyChanged` | See [other bodies](#other-bodies). Integrate orbits with the differences of `time`, which runs with the bodies. |
| `waveTime` | Seconds the waves have run. |
| `weatherTime`, `weatherDt` | Seconds of weather, the planet's time, which the time buttons speed up to 3600 times. |
| `paused` | True while `dt` is 0. |
| `jumped` | The clock was set, the weather moved more than 30 minutes in a step, or the camera moved more than 1 km in a step. Reset your state: the sea may have changed. |

### Structure collision

`sim.collision` has three levels for buildings, and one query for fences and hedges. The precise queries run their own broad phase; a game need not call the first two first.

| Call | Result |
|---|---|
| `collision.towns(at, radius, out?)` | Town outlines overlapped by a horizontal circle. Height is ignored; a radius of zero tests whether the point is inside. |
| `collision.buildings(at, radius, out?)` | Building bounds intersected by a 3D sphere, including individually placed buildings. Each result has a `building` reference, `kind`, `origin`, compound `bounds` and `blocks`. Bounds are axis-aligned in surface axes, in metres from `origin`. Blocks are [upright boxes](#blocks) along the walls. |
| `collision.borders(at, radius, out?)` | Fences and hedges within `radius` metres of `at`, measured along the ground: straight pieces of at most about 3.8 m as `{ kind, a, b, height, thickness }`, with `kind` `"fence"` or `"hedge"`, and `a` and `b` at the foot in the middle of the thickness. |
| `collision.overlapSphere({ at, radius, detail? }, out?)` | Contacts of the sphere with buildings. `detail` is `"surface"` by default, or `"bounds"` for conservative boxes. |
| `collision.sweepSphere({ from, to, radius, detail? })` | The first impact along the whole move, or `null`. A high-speed move does not skip a thin wall. |

Positions accept the same `Point` as the rest of `sim`. Returned points and unit normals are in surface axes. Lengths are metres. An optional `out` array is cleared and filled, so the caller can reuse its storage.

A contact names its `building`, the surface `part`, its `point` on the building, the outward `normal`, and `penetration` in metres. An impact also has `fraction` from 0 to 1 along the move and `startedInside`. A building reference has an `id`, its `town` (or `null` for an individual building), and a `revision`. Do not retain geometry across a revision change.

```js
const { collision } = broland.sim;
const nearby = collision.buildings(ball.position, 30);
const hit = collision.sweepSphere({
  from: ball.position,
  to: nextPosition,
  radius: ball.radius,
  detail: "surface",
});
if (hit) {
  // hit.point is on the building, not at the sphere's centre.
  // The game's solver decides how much motion remains, and whether to roll or bounce.
  console.log(hit.building.id, hit.part, hit.normal, hit.fraction);
}
```

<a id="blocks"></a>**Blocks** are for vehicles and other boxes, which do not fit in a sphere. A building has one, and a second for its wing: `{ foot, right, front, halfWidth, halfDepth, height }`. `foot` is the middle of the bottom of the plinth, `right` and `front` are level unit vectors along the width and depth, and `height` reaches from the foot to the eaves. Roofs, a church's tower and upper floors that jut out are not in them. `examples/backcountry/physics.ts` tests a vehicle's boxes against them.

**Borders** are cut and left out near roads as they are drawn, but stay when the camera is far. Fences are 1.1 m high and 0.1 m thick, hedges 1.3 m and 1.1 m, and hedges of lines under 30 m 0.9 m and 0.9 m. The lumps of a hedge and the bushes and small trees in it are left out.

Town outlines are flattened to within 0.05 m on their tangent plane. Town membership is an area query, not proof of a building collision.

The surface level uses the same geometric shapes as the buildings that are drawn: pitched and hipped roofs, overhangs, wings, projecting floors, church towers, spires and chimneys. Windows, timbers and roof tiles drawn only by the fragment shader have no thickness. Bounds are deliberately conservative and are not suitable for rolling down a roof.

Building queries are independent of town membership. A roof may reach outside the drawn outline; an individual building has no outline at all. They also do not depend on the camera or on GPU loading: nearby descriptors are grounded on the CPU when first queried, then cached. Only a precise query that passes the bounds test builds and caches the detailed collision surfaces. Editing, undo, loading and changes to the ground invalidate it. A planet without buildings returns no contacts.

The engine reports collisions; it does not respond to them. Gravity, friction, restitution, angular motion and a fixed-step solver belong to the game. A rolling sphere needs repeated contacts and sweeps, not only one ray down to a height. Fences and hedges are in `borders` alone, not in the sphere queries. Bridge supports, terrain, trees and vehicles are in none. Use terrain sampling, `sim.trees` and `sim.rails` for the existing queries.

### Drawing into the scene

`window.broland.scene` is what a pipeline of your own needs, and a place to record its draws.

```ts
const { scene } = broland;
const remove = scene.add((pass, view) => {
  pass.setPipeline(pipeline);
  pass.setBindGroup(1, mine);
  pass.setBindGroup(2, scene.lighting.bindGroup);
  pass.draw(3);
});
remove(); // stops it
```

| Field | Meaning |
|---|---|
| `scene.device` | The `GPUDevice`. |
| `scene.frame` | `layout` of bind group 0 and the `wgsl` that declares it (`struct Frame`, `frame.viewProj`, `frame.viewport`, `frame.sunDir`). Group 0 is already bound when `draw` is called. |
| `scene.lighting` | `wgsl`, `layout` and `bindGroup` of the sun and sky, group 2. Prepend `frame.wgsl`, then this, then your shader. It declares `body_RADIUS` (metres) and `body_GRAVITY` (m/s²). Another object at each world. |
| `scene.colorFormat`, `scene.depthFormat` | Targets of the pass: linear HDR radiance and reversed depth (`depthCompare: "greater"`). |
| `scene.sampleCount` | Samples a pixel of the main pass, which is the engine's [4-sample one](frame.md#order-of-a-frame). Every pipeline that `draw` uses needs `multisample: { count: scene.sampleCount }`; one without it fails validation and nothing of the frame is drawn. WebKit runs its fragment shader once a sample. |
| `scene.add(draw, also?)` | Calls `draw(pass, view)` every frame in the main pass, before the rivers and lakes. Returns a function that removes it and what is in `also`. A callback that throws removes them all and the error is logged. |
| `also.ridesCamera(pass, view)` | For meshes the camera travels with: see below. |
| `also.transparent(pass, view)` | For what is seen through: see below. |

- **Positions are relative to the camera.** Planet coordinates do not fit in 32 bits. Subtract `view.surfacePos` from your positions on the CPU, then multiply by `frame.viewProj` in the shader.
- **Light** with `shade_surface(albedo, roughness, normal, offset)`, `offset` being the camera-relative position. It returns radiance with the sun, the sky, and the shadows of clouds, trees and land. Write alpha 1: against the sky it is the share of the pixel you cover. Exposure, air haze and tone mapping come after.
- Your meshes cast no shadows, and do not shade themselves.
- The sea is drawn before you: it covers what you draw below it, and your geometry hides it where nearer. A [hull](../how-to/make-waves.md) keeps it out of the inside of a boat.
- Rivers and lakes are drawn after you and blended over what you draw, so what is under their surface shows through shallow water. Ice hides it.
- `add` in a step listener, or before: `draw` runs after the step of the same frame.

[Sail a boat](../tutorials/sail-a-boat.md) uses it for a yacht and buoys.

#### What rides with the camera

Motion blur knows only that the camera moves, so a cockpit, which moves with it, would be smeared. Draw such meshes a second time in `ridesCamera`: depth only, with a pipeline that has the same vertex stage, no fragment stage and no colour target. The pass has a `depth32float` target; write depth and compare `"greater"`. It runs only while motion blur is on. Those pixels stay sharp and do not smear into what is behind them.

```ts
scene.add(drawCockpit, {
  ridesCamera(pass) {
    pass.setPipeline(cockpitDepth); // the vertex stage of drawCockpit's pipeline alone
    drawCockpitMeshes(pass);
  },
});
```

With the examples' `shared/model.ts` and `shared/screen.ts`, set `ridesCamera = true` on the model or screen instead. `draw` it in `scene.add` as before.

#### What is seen through

`transparent` draws after the sky, clouds and rain, before post-processing, into `scene.colorFormat` with the scene's depth attached read-only. Blend as you like, compare `"greater"` and set `depthWriteEnabled: false`. Draws are not sorted, and air haze is not applied to them, so keep them near the camera. Motion blur treats them as what is behind them.

#### Spin blur

`examples/shared/spin.ts` draws a fast propeller or rotor as a translucent disc with a trace of its blades. The bush plane uses it for its propeller and the sailing game for its wind turbine:

```ts
const disc = discs(scene)(propellerPart, "z", 2); // a Part of loadGlb, its axis and blades
// in `transparent`, with the matrix last given to model.move and 0 to 1 for how far to take over
disc.draw(pass, view, position, axes, matrix, fade);
```

Hide the blades once `fade` passes a half, as the examples do.

### World and editor

For a game that brings its own [world file](world-files.md) and waits while the player edits. Both appear once the world saved in the browser has loaded, a little after `broland.sim`.

| Member | Meaning |
|---|---|
| `broland.world.name` | The name of the world that is loaded. |
| `broland.world.load(file)` | Replaces the world with the one in a `.planet` `Blob`, like Import on the World tab: the camera and clock are the file's, the undo history is cleared, and it replaces the world saved in the browser. Rejects with a message for the user and changes nothing if the file cannot be read. |
| `broland.world.sky(sky)` | Shows another weather and clock, without making them the world's: the world goes on saving its own, so the next visit has that. `sky` is `{ time, weather, weatherTime }`, all optional: the clock in seconds, as `sim.time`, [weather settings](weather.md#controls) laid over the world's, and how many seconds of that weather have gone by, 0 if left out. So a seed gives the same sky every time. `null` brings the world's weather and clock back as they were. `load` and New world drop the shown sky. |
| `broland.world.drive(source)` | For a game that keeps its own clock and weather, as one shared over a network. `source` is called once a frame and returns a `sky` as above with all three filled in, which the world shows without saving it. The clock may run thousands of times real speed, or jump: more than 30 minutes in a frame counts as a jump of the clock and sets `step.jumped`, less is time gone by. The waves and `step.dt` keep real time. Pause does not hold the clock or weather back. The winds have carried the weather as far as if it had always had these settings, so all who are told the same see the same. `null`, or `sky`, ends it. |
| `broland.editing` | True while the editor is open. Hold your vehicle and give the camera back with `sim.look(null)`, so that the player can fly about and build. |
| `broland.settings(parent)` | Builds the rows of the [Settings tab](interface.md#settings) into an element of yours, for a game without the editor ([a page that is only a game](interface.md#a-page-that-is-only-a-game)). Returns `{ refresh() }`, which updates the screen and scene sizes shown; call it while the rows show. There from the start, like `broland.sim`. A change made here does not show in another copy that is open already. |

```ts
if (broland.world.name !== "My airfields") {
  await broland.world.load(await (await fetch("airfields.planet")).blob());
}
```

[Build a bush plane game](../tutorials/bush-planes.md) uses both.

### Towns

`broland.towns` makes [towns](towns.md) as the editor does, and stands single buildings, fences and hedges. It appears with `broland.world`, and only on Terra. Lengths are metres, headings degrees clockwise from north, and a `Point` is as [above](#units-and-axes).

| Member | Result |
|---|---|
| `towns.kinds` | The kinds of town (`growth`, `farmland`, `cells`): `{ id, name, presets, settings }`. Each setting has its `type`, and `min` and `max` or `options`. |
| `towns.make(request)` | A promise of `{ id, buildings, plots, problem }`, kept when the town is made. |
| `towns.remove(id)` | Removes a town and its streets. |
| `towns.list()` | The towns that are made: `{ id, kind, preset, lat, lon, buildings, problem }`. `preset` is `null` if the settings were changed. |
| `towns.buildings(id)` | `{ kind, lat, lon, heading, width, depth, storeys }` for each building. |
| `towns.place(placing)` | Stands buildings and borders that are no town. Returns `{ remove() }`. |

`make` takes a `kind` and either `at` with a `radius` of 20 to 3,000 m, or an `outline` of three or more points within 5,000 m of its middle. The layout has [limits of its own](towns.md) on size. Optional: `preset` (the first if left out), `seed` (random if left out), `settings` (in place of the preset's), `looks` and `trees` (0 to 1). Settings are as stored: shares from 0 to 1, and `steepest` as rise over run.

```js
const town = await broland.towns.make({
  kind: "cells", preset: "Stone", seed: 7, at: { lat: 46.5, lon: 8 }, radius: 200,
  settings: { gates: 3 },
});
if (town.problem) console.warn(town.problem);
```

`place` takes `at` and `buildings`, and optionally `borders` and `looks`. A building has a `kind` (`house`, `large`, `barn`, `shed`, `church`, `row`, `back`, `inn`), and may have `east` and `north` of `at`, `heading` (the way its front looks), `width` and `depth` (1 to 100 m), `storeys` (1 to 7, but 1 or 2 for `back` and 3 or 4 for `inn`; barns, sheds and churches have a fixed height) and `seed`. A border is `{ from: [east, north], to: [east, north], kind: "fence" | "hedge" }`. Plants keep off the buildings, and a building that would stand on a road is not shown.

```js
const camp = broland.towns.place({
  at: { lat: 46.5, lon: 8 },
  buildings: [{ kind: "barn", heading: 90 }, { kind: "house", east: 25, north: 5 }],
  borders: [{ from: [-20, -20], to: [35, -20], kind: "fence" }],
});
camp.remove();
```

**Saved.** A made town is part of the world, like a drawn one: it is saved, and can be edited and undone. What `place` stands is not saved and not undone. It stays when a world is loaded, until you remove it, leave Terra or leave the page.

**Leaving Terra.** `broland.towns` belongs to the Terra you are at. After a flight to another world and back, take it again: calls on the one you kept throw, and a `make` that was not finished rejects.

**Errors.** A wrong name or a number out of range throws, in `make` as a rejected promise, with a message that says what is allowed. So does an id with no town. `make` also rejects if the town is removed before it is made. A town that could not be laid out is not an error: it is kept with no buildings, and `problem` says why.

## How it works

`Simulators.update` runs once a frame before the camera moves (`src/globe.ts`). It calls the step listeners, then dispatches one compute pass for the points they sampled.

**Ground.** `probe.sample` asks the CPU height field (`src/planet/terrain.ts`, `CpuHeightField`) for the height of the finest terrain tiles, with the vector features (`src/vector/shape.ts`) and painting applied. It asks again when a point has moved 1 cm, when roads, rivers or lakes change or load, and when paint changes. A still point costs no lookup.

**Surface** (`src/sim/surface.ts`). The roadway and water edges come from `nearestEdges` in `src/vector/shape.ts`. The land's kind follows `surface()` in `src/planet/terrain.wgsl`: the dominant biome, the temperature and moisture of the climate, the height, the slope over 1 m, and for deserts the loose sand and dry washes of `src/planet/landforms.ts`. It is looked up again when the point has moved 1 m. Ice, fresh snow and wetness are added every step.

| Land | Condition |
|---|---|
| `sand` or `dirt` | Below sea level: sand down to 100 m, dirt below that and in wetland. |
| `rock` | Alpine, or steeper than 30° (42° in full rainforest). |
| `sand` | Below 4 m, above 2 °C, not wetland: beach. |
| `sand` or `dirt` | Desert: sand on dunes and in dry washes. |
| `dirt` | Shrubland, and temperate forest with moisture under 0.31. |
| `grass` | Every other biome. |

A lasting snow field needs cold (the climate's temperature, made ragged by noise, around −9 °C or lower, −7 °C on high mountains) and gentle ground, under about 36°, or 30° on high mountains.

**Water.** The sea is read from the GPU by the code that draws it (`src/sim/probe.wgsl` with the ocean's functions). A reading is 1 or 2 frames old, at times 3, and is carried forward with the surface's rise and slope. A moving point is asked for ahead of its path. A new point is ready after about 4 steps, and one that jumps more than 10 m is not ready again for a few steps. Lakes have the wind's waves, read in the same way and by the same function that moves their drawn surface; like it, they die out towards the shore and between 390 and 600 m from the camera. Rivers and ice are level and come from the CPU at once; a probe with `wakes` adds the GPU's reading of the wakes and splashes to them, as late as on the sea. Whether ice carries follows `src/rivers/ice.ts`, the rule that lets the player walk on it.

**Air.** Temperature and humidity are those of `src/weather/local.ts` at the point: the climate's temperature, the Sky tab's offset, 6.5 K per kilometre up to 11 km, and near the ground a swing over the day. Pressure is 101,325 Pa times the air's density setting, falling exponentially with height; weather systems do not change it. Density follows from pressure, temperature and vapour. Wind is `Wind.at` of `src/wind/index.ts` ([wind](wind.md)).

**Camera.** `Navigator.hold` in `src/nav/index.ts` puts the camera in the surface frame. Its velocity is the movement of the pose divided by the length of the frame in which the pose was given.

## Interfaces

Exported types of `src/sim/index.ts`:

```ts
type Point = Vec3 | { lat: number; lon: number; height?: number; body?: string };
interface World {
  name: string; radius: number; mass: number; sphereOfInfluence: number;
  axes?: Vec3; day?: number; parent?: World;
  at(time: number): { position: Vec3; velocity: Vec3 };
}
type GroundKind = "ice" | "road" | "grass" | "dirt" | "sand" | "rock";
type SurfaceKind = GroundKind | "water" | "snow";

interface Surface { kind: SurfaceKind; under: GroundKind; snow: number; wetness: number }
interface Pose { position: Point; forward: Vec3; up?: Vec3 }
interface Water { height: number; normal: [number, number, number]; velocity: [number, number, number]; rise: number }
interface Step { body: World; bodyChanged?: World; time: number; dt: number; waveTime: number; weatherTime: number; weatherDt: number; paused: boolean; jumped: boolean }

interface Sample {
  ready: boolean;
  water: Water | null;
  ground: number;
  track: number;
  soft: number;
  surface: Surface;
  depth: number;
  ice: number;
  wind: [number, number, number];
  airDensity: number;
  pressure: number;
  temperature: number;
  humidity: number;
  rain: number;
  snow: number;
}

/** `src/scene.ts` */
interface Scene {
  readonly device: GPUDevice;
  readonly frame: { readonly layout: GPUBindGroupLayout; readonly wgsl: string };
  readonly lighting: { readonly wgsl: string; readonly layout: GPUBindGroupLayout; readonly bindGroup: GPUBindGroup };
  readonly colorFormat: GPUTextureFormat;
  readonly depthFormat: GPUTextureFormat;
  readonly sampleCount: number;
  add(draw: (pass: GPURenderPassEncoder, view: ViewState) => void): () => void;
}
/** `ViewState` is in `src/contracts.ts`: among others `surfacePos`, `orientation`, `fovY`, `sunOffset`. */

interface Probe { sample(points: readonly Point[]): readonly Sample[]; close(): void }
interface Tree { readonly point: Vec3; readonly trunk: number; readonly height: number }
interface Building { readonly point: Vec3; readonly along: Vec3; readonly width: number; readonly depth: number; readonly height: number }
interface Rail { readonly a: Vec3; readonly b: Vec3; readonly height: number }
/** Of `Simulators`. */
trees(at: Point, radius: number): Tree[];
cityBuildings(at: Point, radius: number): Building[];
rails(at: Point, radius: number): Rail[];
press(from: Point, to: Point, width: number, load: number): void;
interface LocalFrame {
  origin: Vec3; east: Vec3; north: Vec3; up: Vec3;
  point(east: number, north: number, up?: number): Vec3;
  local(v: Vec3): Vec3;
}
```

## Constants that matter

| Value | Unit | Meaning | File |
|---|---|---|---|
| 128 | points | Most that all probes hold together | `src/sim/index.ts` |
| 0.01 | m | Movement before the ground is looked up again | `src/sim/index.ts` |
| 1 | m | Movement before the land's kind is looked up again; span of its slope | `src/sim/index.ts` |
| 100 | m | A larger jump of a point or the camera drops the water's history | `src/sim/index.ts` |
| 0.5 | s | Oldest water reading carried forward | `src/sim/index.ts` |
| 2 | m | Width of the sand bank along rivers and lakes | `src/sim/surface.ts` |
| 2.5 | cm | Fresh snow from which the kind is `"snow"` | `src/sim/surface.ts` |

## Cost

With no probes, no listeners and nothing added to the scene, nothing runs.

CPU time for one `probe.sample`, measured in the running page on land near the start point:

| Points | Still | Moving |
|---|---|---|
| 4 wheels off a road | 0.01–0.04 ms | 0.03–0.1 ms |
| 4 wheels on a road | 0.01–0.04 ms | 0.1–0.3 ms |
| 8 | 0.03 ms | 0.06 ms |
| 64 | 0.25 ms | 0.45 ms |

Ground near roads and water costs more, because the height is filtered over nine lookups there. The GPU work for 64 points is too small to see in the frame time.

## Accuracy

### Ground

Within 100 m of the camera, `ground` differs from the triangles of the finest terrain mesh, whose vertices are 0.76 m apart, by 5 mm rms and 2.4 cm at most, and on a road by less than 2 mm. This compares `ground` between vertices with `ground` at the vertices, and so leaves out the GPU's own rounding; the distance readout, which has 0.1 m steps, agrees on a road. The road mesh is drawn 2 cm above. Farther from the camera the terrain is drawn coarser and can differ more. Plants, rocks and buildings are not ground.

A ground normal is not reported: take it from the heights of your own wheels or feet.

### Water

Error against the reading made of the same frame, 64 still points within 100 m:

| Sea | Height rms / largest | Rise rms / largest |
|---|---|---|
| Storm, 6.9 m significant | 5 mm / 6 cm | 0.08 m/s / 0.7 m/s |
| Light swell, 1.8 m | 1.4 mm / 1.4 cm | 0.04 m/s / 0.2 m/s |
| Coast, 6 to 10 m deep | 3 mm / 3 cm | 0.06 m/s / 0.4 m/s |

The drawn triangles differ from the smooth surface that is read by another 1 cm rms, 8 cm at most. Points moving in the storm: height 2 cm rms and 30 cm at most at 5 m/s, 4 cm rms and 40 cm at most at 20 m/s.

## Limits

- One sea state, that of the camera. Use points within a few kilometres of it. High above the sea no waves are made and the surface reads flat.
- Waves are made for wind up to about 20 m/s.
- No surf or breaking waves, and no currents. Flowing rivers are flat and still but for wakes and splashes.
- Surface kinds are an approximation of the picture: see [sample the ground](../how-to/sample-the-ground.md#where-it-differs-from-the-picture).
- Roads are roads whatever they are made of: a dirt track and a motorway both read `"road"`, median included. There are no tunnels.
- The planet's own rivers and lakes exist only near the camera: they load within 60 to 150 km, and from high up the narrow ones are left out. Sample near the camera.
- Fresh snow and wetness are the camera's, and so is rain.
- No visibility distance and no cloud data.
- Nothing automatically blocks you. Games use `sim.collision` for buildings, fences and hedges, `sim.trees` for trunks and `sim.rails` for guardrails, and apply their own response. Shrubs, grass, and bridges' supports and abutments are not reported.
