# Backcountry

An offroad driving game beside the engine: five vehicles in the desert, on a snowfield and in the rainforest. It shows how to drive a rigid body on `broland.sim`, ask where the trees are, leave ruts, draw your own models through `broland.scene`, and step aside while the world editor is open. How it is built: [the tutorial](../../docs/tutorials/offroad-game.md).

## Run

```sh
mise exec -- bun run example backcountry
mise exec -- bunx serve dist-examples/backcountry
```

## Controls

| Key | What it does |
|---|---|
| `W` or `↑` | Drive; in automatic, brakes first while reversing |
| `S` or `↓` | Brake, then in automatic reverse |
| `A` `D` or `←` `→` | Steer |
| `Space` | Brake |
| `Q` `E` | Gear down, up (switches to the manual gearbox) |
| `L` | Lights |
| `C` | Camera behind or in the driver's seat |
| Drag | Look around |
| Wheel | Zoom the chase camera, out to 4 km |
| \` (backquote) | The engine's debug HUD |
| \\ (backslash) | The engine's video settings |
| `R` | Set the vehicle upright where it is, with the same fuel |
| `V` | Edit the world |

Full lock is less at speed, enough for the tyres to grip as hard as they can without sliding the vehicle out, and the front wheels follow the rear into a slide.

The cards also choose the gearbox, go **Back to start** with a full tank, return to the choice of vehicle and place, and **Restore the world**, which undoes your edits.

## Vehicles

The values are the design estimates of the vehicle kit, not those of real vehicles.

| Vehicle | Wheels | Drive | Mass | Tyre diameter | Power | Gears | Tank |
|---|---|---|---:|---:|---:|---:|---:|
| Quarry 88, tractor unit | 8 | all | 20,500 kg | 1.54 m | 640 hp | 8 | 380 L |
| Pika 44, utility truck | 4 | all | 2,850 kg | 0.98 m | 145 hp | 5 | 80 L |
| Ranger 88, cargo carrier | 8 | all | 11,100 kg | 1.36 m | 460 hp | 8 | 260 L |
| Birch 71, small scout | 4 | all | 1,320 kg | 0.76 m | 125 hp | 5 | 42 L |
| Dune 2, sand rail | 4 | rear | 690 kg | 0.86 m | 600 hp | 6 | 32 L |

## Locations

| Location | Biome | Latitude, longitude | Heading |
|---|---|---|---:|
| Mirage Lake | Desert | −34.859, −166.016 | 225° |
| Sea of Dunes | Desert | −22.309, 153.832 | 350° |
| Table Lands | Desert | −29.525, 125.205 | 0° |
| Dry Wash | Desert | −14.037, −163.083 | 10° |
| Whiteout Flats | Tundra | −54.500, −160.013 | 0° |
| Frost Hills | Tundra | −54.505, −160.025 | 280° |
| Mud Run | Rainforest | −20.201, 175.532 | 30° |

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page: the engine's script, then the game. |
| `main.ts` | The game: loading the world, choosing, keys, readouts, each step and draw. |
| `physics.ts` | The rigid body: suspension, tyres, water, hard points, trees, guardrails, fences, hedges, houses and tyre tracks. |
| `powertrain.ts` | The kit's engine, gearbox and fuel tank. |
| `camera.ts` | Chase and driver's views. |
| `pose.ts` | Moves the wheels, steering wheel and needles, and lights the lamps. |
| `hud.ts` | The start card and the driving cards. |
| `fleet.ts`, `assets/fleet.json` | The vehicles' numbers and their types. |
| `assets/models/` | A GLB for each vehicle. |
| `locations.ts`, `locations.json` | The places to start, and the world's name. |
| `vec.ts` | Vector arithmetic. |
| `world.ts`, `world.planet` | The script that makes the world, and the world. |
| `files.json` | What the build copies as it is. |

`examples/shared/` draws the models (`model.ts`), says what the engine leaves on `window` (`broland.ts`) and hands the camera to the editor (`editing.ts`).

## Change the world

Edit `world.ts` or `locations.json`, then make the world again:

```sh
mise exec -- bun examples/backcountry/world.ts
```

A visitor who has the earlier world of the same name keeps it until **Restore the world**.

## Limits

- Trees do not bend or break, and vehicles take no damage. Guardrails, on bridges too, fences, hedges and the walls of houses stop a vehicle and do not give way. Shrubs, rocks, bridge supports and the trees that stand in hedges do not block.
- Tyres are one grip number for each surface and a shared limit for driving and steering. There are no differentials; engine force is split evenly between the driven wheels.
- Ground is read once a frame and carried on by its overall slope between readings, so a sharp step is felt late at speed.
- Water drags on the wheels and, deep enough, stops the engine. Vehicles make no wake and do not float.
- Lamps glow but light nothing: the engine has no lights of a game's own.
- There is no sound, and the only way to refuel is **Back to start**.
- The vehicles cast no shadows.
- Ruts are shaded within about 60 m of the camera and have depth within 30 m.
