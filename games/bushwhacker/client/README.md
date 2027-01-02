# Bush Whacker

A lobby to join and choose a plane in, and then the bush plane game, with the other players' planes in it: see [the design](../../../docs/design/bushwhacker.md). A flying game beside the engine: the kit's six aircraft, airfields in every biome, and hops between them. It shows how to bring a saved world, fly a simulation on `broland.sim`, draw your own things through `broland.scene`. How it is built: [the tutorial](../../../docs/tutorials/bush-planes.md).

## Run

```sh
mise exec -- bun run example bushwhacker
mise exec -- bunx serve dist-examples/bushwhacker
```

## Aircraft

| Aircraft | Where it flies from |
|---|---|
| Bush plane on wheels (Kestrel) | Land airfields and ice strips |
| Bush plane on floats (Osprey) | Water lanes |
| Bush plane on skis (Lynx) | Snow fields and ice strips |
| Veyra S2, twin jet | Long airfields (2000 m or more) that are not snow |
| Torren T4, four-engine transport | Long airfields that are not snow |
| Torren T4 Polar, with skis and wheels | Skis: the long snow field. Wheels: the other long airfields |

Petrel Ice, on a tundra lake 28 km from Polar Station, and Fulmar Ice, on a lake 18 km from Far Ice, are strips on frozen lakes. On bare ice the brakes and the sideways grip hold a quarter of what they hold elsewhere, so allow a long roll to stop and turn gently. The ice carries in the game's own weather; with a much warmer setting or another time of year it is open water, and a plane put there crashes.

The lobby asks for a name and shows who is on. After joining, or with **Fly alone**, it picks the aircraft, its gear, the airfield and whether to start on the runway or in the air (150 m up for the bush plane, 500 m for the others). Airfields that do not suit are greyed out. Alone, you also pick the weather: Fair (as always), Windy, Stormy or Night. Those who join fly in the usual weather. The bush plane's gear can also be changed on the **Flight** tab while it stands still on an airfield that suits the new gear.

## In flight

The card at the bottom left has four tabs. **Flight** shows speed, height above the ground, vertical speed, heading and the plane's state. **Nav** has the goal and the distances to the airfields: the chosen goal is marked in the world, with an arrow at the screen's edge while it is out of view. **Players** says how many are online and lists the 10 closest. **Controls** has flight assistance and the lights, with the ground under you and the flight time. Under the tabs are **Pause** and **Plane and airfield**.

The gear beside the card, or the backslash key, opens the engine's [video settings](../../../docs/reference/interface.md#video-settings-backslash). Your plane stands still while they are open; the others fly on. The **Keys** card at the bottom right lists the keys.

## Keys

| Key | What it does |
|---|---|
| Arrows, `A` `D` | Bank, nose up and down (`↓` pulls) |
| `Q` `E` | Rudder, nose wheel |
| `W` `S` | Power |
| `F` | Flaps down a notch, up with Shift |
| `T` `Y` `U` | Trim pitch, roll, rudder while held; the other way with Shift |
| `B` | Brake; lets off the parking brake |
| `I` | Engines on, off |
| `1`–`4` | One engine off and on: `1` `2` for the jet, `1`–`4` for a transport |
| `G` | Gear up, down (jet and transports; not up while on the ground) |
| `K` | Skis or wheels (Polar) |
| `P` | Arm the spoilers (jet and transports) |
| `Z` | Autothrottle: holds the speed it was switched on at (jet) |
| `O` | Cargo ramp (transports) |
| `X` | Gentle descent (bush plane) |
| `L`, `N` | Taxi and landing lights; navigation lights and strobe |
| `C`, drag, wheel | Next camera, look around, zoom |
| `R` | Start over |
| `H` | Hide, show the interface |
| `\` | Video settings |
| `Esc` | Close the settings |

The jet and the transports stand on the runway with the parking brake on and takeoff flaps set. Release the brake with `B`, give full power, and pull at about 250 km/h. They drift on the ground, most on skis: steer with `Q` and `E`.

In the pilot's view, a click on a cockpit switch works it; Shift-click steps flaps and trim the other way. The camera has chase, tail, pilot and side views, and a cargo view in the Torren and Torren Polar; the outside distances fit the size of the aircraft.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page: the engine's script, the kit, the game. |
| `main.ts` | The game: loading the world, keys, score, readouts. |
| `flight.ts` | Flies one plane with the kit: start on a runway, in the air or, once it is there, on water; no reset after jumps. |
| `ice.ts` | Stands a plane on a frozen lake, and makes bare ice slippery. |
| `pilot.ts` | The switches, and from keys to the kit's stick: the assistance and the gentle descent. |
| `rig.ts`, `airframe.d.ts` | Moves the surfaces, gear, ramp, stick and levers, and lights the lamps. |
| `floats.ts` | The floats' wakes and splashes. |
| `trees.ts` | Crashes a plane whose wing or fuselage strikes a trunk. |
| `camera.ts` | The camera views. |
| `cockpit.ts`, `instruments.d.ts` | The gauges, switches and pilot's eye, read from the plane's model, and the types of the kit's painter. |
| `markers.ts` | Cones, boards, buoys, windsocks and beacons. |
| `lobby.ts` | The screen before a flight: joining, who is on, the plane and the airfield. |
| `net.ts` | The relay: who is on, joining, sending the plane's state and taking the others'. |
| `others.ts` | Where each other player's plane is now, their names over the view, and the nearest. |
| `fleet.ts`, `fleet.wgsl` | Draws the other planes, instanced. |
| `turntable.ts` | The chosen plane, turning. |
| `hud.ts` | The card's tabs and the card of keys. |
| `settings.ts` | The gear that opens the engine's video settings. |
| `goal.ts` | The mark over the goal. |
| `airfields.json` | Name, biome, surface, middle, heading, length and width of each airfield. |
| `airfields-shared.ts` | What the game and the world script both use. |
| `airfields.ts`, `airfields.planet` | The script that makes the world, and the world. |
| `files.json` | What the build copies as it is. |
| `assets/` | The kit, unchanged: flight model, models and specifications. `models/tandem.glb` is the bush plane with all three gears; `veyra.glb`, `torren.glb` and `torrenpolar.glb` are the others. |

The [flight lab](https://broland-docs.surge.sh/examples/flight-lab/) shows the aircraft and their numbers. Specifications (PDF): [Kestrel](https://broland-docs.surge.sh/examples/flight-lab/kestrel.pdf), [Osprey](https://broland-docs.surge.sh/examples/flight-lab/osprey.pdf), [Lynx](https://broland-docs.surge.sh/examples/flight-lab/lynx.pdf), [Veyra](https://broland-docs.surge.sh/examples/flight-lab/veyra.pdf), [Torren](https://broland-docs.surge.sh/examples/flight-lab/torren.pdf), [Torren Polar](https://broland-docs.surge.sh/examples/flight-lab/torrenpolar.pdf).

`examples/shared/` draws the models (`model.ts` with `paint.wgsl`, and `draw.ts` in the lobby) and the gauges (`screen.ts`), says what the engine leaves on `window` (`broland.ts`).

## Assistance

The kit flies a plane as it would be: it stalls, noses over under hard brakes and drags a wing. Keys are all or nothing, so `pilot.ts` helps the bush plane by default. The jet and the transports get the keys as they are.

- Pull eases off before the stall.
- On the ground and up to 3 m above it the plane keeps its heading and its wings level while no key says otherwise; the arrows steer.
- The brakes let go while the tail is up, and hold a plane that is parked.

**Flight assistance** on the **Controls** tab turns all of it off, and the browser remembers it. The keys then move the kit's controls as they are, and only `Q` and `E` steer on the ground. The gentle descent (`X`) works either way.

## Change the airfields

Edit `airfields.json`, then make the world again:

```sh
mise exec -- bun games/bushwhacker/client/airfields.ts
```

It prints each runway's grade. The game replaces a stored world that has another name than `WORLD_NAME` (`airfields-shared.ts`) by its own, edits included. A visitor whose world has the same name keeps it until **Restore airfields**.

## Limits

- The jet and the transports have no help in flying or on the ground.
- There is no cargo to load: the ramp only opens and closes.
- Other players' planes show no control surfaces moving, and their propellers turn at a rate guessed from their speed. They can be flown through. There is no automatic reconnect.
- The taxi and landing lights glow but light nothing: the engine has no lights of a game's own.
- Only the wing and fuselage strike trees, and only their trunks, up to the tree's height: wheels, skis, floats, the fin and the leaves pass through, as do creeping plants and trees not yet built.
- Fuel lasts for hours; coming to rest on an airfield fills the tank.

## Motion blur

The plane and its panel ride with the camera (`ridesCamera`), so motion blur leaves them sharp. Above idle the propeller's blades give way to a translucent disc (`examples/shared/spin.ts`). See the [Simulator API](../../../docs/reference/simulator-api.md#what-rides-with-the-camera).
