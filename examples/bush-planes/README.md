# Bush planes

A flying game beside the engine: three bush planes, airfields in every biome, and hops between them. It shows how to bring a saved world, fly a simulation on `broland.sim`, draw your own things through `broland.scene`, and step aside while the world editor is open. How it is built: [the tutorial](../../docs/tutorials/bush-planes.md).

## Run

```sh
mise exec -- bun run example bush-planes
mise exec -- bunx serve dist-examples/bush-planes
```

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page: the engine's script, the kit, the game. |
| `main.ts` | The game: loading the world, keys, score, readouts. |
| `flight.ts` | Flies one plane with the kit: start on a runway or, once it is there, on water; no reset after jumps. |
| `pilot.ts` | From keys to the kit's stick: the assistance and the gentle descent. |
| `rig.ts`, `airframe.d.ts` | Moves the surfaces, wheels, skis, stick and lever, and lights the lamps. |
| `floats.ts` | The floats' wakes and splashes. |
| `trees.ts` | Crashes a plane whose wing or fuselage strikes a trunk. |
| `camera.ts` | Chase, tail, pilot and side views. |
| `cockpit.ts`, `instruments.d.ts` | The gauges and the pilot's eye, read from the plane's model, and the types of the kit's painter. |
| `markers.ts` | Cones, boards, buoys, windsocks and beacons. |
| `hud.ts` | The start card and the flight cards. |
| `airfields.json` | Name, biome, surface, middle, heading, length and width of each airfield. |
| `airfields-shared.ts` | What the game and the world script both use. |
| `airfields.ts`, `airfields.planet` | The script that makes the world, and the world. |
| `files.json` | What the build copies as it is. |
| `assets/` | The planes' models and flight model, unchanged. |

`examples/shared/` draws the models (`model.ts`) and the gauges (`screen.ts`), says what the engine leaves on `window` (`broland.ts`) and hands the camera to the editor (`editing.ts`).

The mouse wheel zooms the chase, tail and side cameras, out to 4 km. `G` opens the engine's debug view.

## Assistance

The kit flies a plane as it would be: it stalls, noses over under hard brakes and drags a wing. Keys are all or nothing, so `pilot.ts` helps by default:

- Pull eases off before the stall.
- On the ground and up to 3 m above it the plane keeps its heading and its wings level while no key says otherwise; the arrows steer.
- The brakes let go while the tail is up, and hold a plane that is parked.

`H` turns all of it off, and the browser remembers it. The keys then move the kit's controls as they are, and only `Q` and `E` steer on the ground. The gentle descent (`X`) works either way.

## Change the airfields

Edit `airfields.json`, then make the world again:

```sh
mise exec -- bun examples/bush-planes/airfields.ts
```

It prints each runway's grade. A visitor who has the earlier world keeps it until **Restore airfields**.

## Limits

- The taxi and landing lights glow but light nothing: the engine has no lights of a game's own.
- Only the wing and fuselage strike trees, and only their trunks, up to the tree's height: wheels, skis, floats, the fin and the leaves pass through, as do creeping plants and trees not yet built.
- Fuel lasts for hours; coming to rest on an airfield fills the tank.

## Motion blur

The plane and its panel ride with the camera (`ridesCamera`), so motion blur leaves them sharp. Above idle the propeller's blades give way to a translucent disc (`../shared/spin.ts`). See the [Simulator API](../../docs/reference/simulator-api.md#what-rides-with-the-camera).
