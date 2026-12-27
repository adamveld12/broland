# Make waves

Hulls leave a wake on the sea, on lakes and on rivers, and splashes send out rings. Both are on `window.broland.sim`; lengths are in metres and speeds in metres a second.

![Two wakes crossing, seen from above](../images/ocean-wake.webp)
*Two hulls crossing: their waves add up, crest on crest and crest on trough.*

Fly over the sea, a few tens of metres up, and paste this into the browser console:

```js
const sea = broland.sim.frame(); // on the sea under the camera
const hull = broland.sim.hull({ length: 14, beam: 4.4, draught: 2, cut: false });
let north = 0;
broland.sim.onStep(({ dt }) => hull.move(sea.point(0, (north += 5 * dt)), sea.north));
broland.sim.splash(sea.point(20, 60), { radius: 2, height: 1.5 });
```

A splash rings out ahead, and a wake runs north from under you. `hull.close()` takes the hull and its wake away.

## A hull

```ts
const hull = broland.sim.hull({ length, beam, draught, outline?, wake?, foam?, cut? });
hull.move(position, forward, up?); // every step
hull.lift(); // out of the water
hull.close();
```

| Field | Meaning |
|---|---|
| `length`, `beam`, `draught` | Size along, across and below the water. |
| `outline` | Widths as shares of the beam at equal steps from stern to bow. A pointed bow if left out. |
| `wake`, `foam` | Strengths of its waves and its foam: 1 if left out, 0 for none. |
| `cut` | Keep the water out of the hull. True if left out; set it false when you draw nothing there, or you see a hole. |
| `position` | The middle of the waterline: a surface-axes position or `{ lat, lon, height }`. |
| `forward`, `up` | Towards the bow and towards the deck, surface axes. `up` is the planet's vertical if left out. |

`lift` is for a hull that leaves the water, such as a floatplane taking off: it cuts no hole and makes no more waves, what is behind it fades over 50 s, and the next `move` puts it back with a new track.

The speed comes from the moves, so call `move` every step, also while the hull lies still. A jump of more than 20 m in a step starts a new wake.

The waves are longer the faster the hull goes: those across the track are about 0.64 v² long (v in m/s). Under 1 m/s there is little more than ripples.

## A splash

```ts
broland.sim.splash(position, { radius, height });
```

`radius` is the size of what struck the water and `height` how high it throws the water. A floatplane touching down might use `{ radius: 3, height: 1 }`, a jumping fish `{ radius: 0.3, height: 0.3 }`. There is nothing to close. 64 run at once; one more replaces the oldest.

## Things that rock

A probe feels wakes and splashes only if it asks:

```js
const buoys = broland.sim.probe({ wakes: true });
const own = broland.sim.probe({ wakes: true, except: hull }); // the points of that hull
```

Height, normal, rise and velocity then include them. Name a boat's own hull in `except`, or its waves shake it. The sailing game's buoys use this.

## Several boats

Up to 16 hulls at once. Their waves add with their phases, so wakes that cross interfere. Each hull needs its own `hull()`, and its own probe with `except` if it floats on a probe.

## Limits

- On rivers and lakes the surface stays level: wakes show in its reflections and foam. Probes with `wakes: true` still ride them. Ice shows none.
- A wake stays in water at about its hull's height: water more than 8 to 12 m higher or lower shows none of it, and probes there feel none past 10 m.
- Wakes do not follow a river's current.
- Waves and foam are drawn in one window 512 m wide around the hull nearest the camera (without hulls, the nearest splash), placed mostly astern of it. A hull or splash outside the window, or more than 10 m above or below that one, is not drawn, though probes still feel it. A track keeps its waves for 50 s.
- Nothing is drawn above 6 km or further than 20 km from the camera.
- Wakes are not reflected from shores or hulls, and do not bend around coasts.
- Waves shorter than about 2 m are left out, and high seas hide the rest.
