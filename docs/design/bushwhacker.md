# Bushwhacker

A multiplayer version of the bush plane game. Status: the relay server (`games/bushwhacker/relay/`) is built. The client (`games/bushwhacker/client/`) has the lobby, joins, sends its own plane's state and draws the other players' planes with their names.

## Goals

- Hundreds to a few thousand players in one shared world.
- A name at the start, then fly: no accounts and no rooms.
- The six aircraft of the bush plane game: `kestrel`, `osprey`, `lynx`, `veyra`, `torren` and `torrenpolar`.
- Positions, attitude, speed and lamps over UDP, as few bytes and packets as is practical.
- A list at the bottom right: the number of players, and the 10 nearest within 150 km.
- One clock and weather for all who have joined, set by whoever runs the relay.

## Not goals

- Plane collisions.
- The world editor: it is disabled, so that everyone flies the same world.
- Preventing cheating. The relay checks the shape and rate of packets, not whether a flight is possible.

## Parts

```mermaid
flowchart LR
  accTitle: The parts of Bushwhacker
  K[Flight kit, own plane only] -->|state| R[Relay server]
  R -->|states, who is near| O[Other planes' snapshots]
  O --> D[Instanced models]
  O --> L[Names and list]
  R --> A[HTTP API and metrics]
```

### Game

It is built in `games/bushwhacker/client/`, on the flight, camera, rigging and HUD modules that are there. The engine does not change. Only the own plane runs the kit, so other planes use none of the engine's 128 probe points.

For each other player the game keeps the last states that came (`others.ts`). Their sequence is a clock of 0.1 s, so each is stamped with the sender's time, whatever the network did to its arrival. The sender's clock against one's own is taken to be the least of arrival time less sequence, rising very slowly, and a new estimate is taken up at 5% of real time so that no plane jumps or goes back. Each plane is shown 250 ms in the past: position in 64 bits between the two states about that time, roll, pitch and yaw by the shortest way. Past the last state it carries on along the last two for up to 1.5 s, then holds. A move faster than 1,000 m/s is a jump and is not flown through. All of this runs on real time, not the engine's clock: pausing stops one's own plane only.

### Other players' planes

Built from the same GLB files when the first plane of a model comes near, with no new artwork (`fleet.ts`). Instrument panels, switches, pedals, levers, sticks and throttles are left out, and control surfaces stay at neutral. Each model file is one mesh with a part number for each vertex, and one instanced draw call: the shader turns or hides the parts.

| Model file | Planes | Parts that move or vanish |
|---|---|---|
| `tandem.glb` | `kestrel`, `osprey`, `lynx` | propeller, lamps, each plane's own gear |
| `veyra.glb` | `veyra` | landing gear, lamps |
| `torren.glb` | `torren` | propellers, landing gear, ramp, cargo door, lamps |
| `torrenpolar.glb` | `torrenpolar` | as `torren`, and skis |

That is 4 draws at most, however many planes there are. A plane's instance holds its placement, propeller angle, ramp, lamp bits and gear: 64 bytes.

- **Propellers** turn at a rate guessed from airspeed, slow enough that the blades do not seem to turn backwards. The Veyra's fans are not turned.
- **Landing gear** of `veyra` and the transports is hidden when retracted, and so are the skis. Skis that are off are lifted.
- **Ramp and cargo door** of the transports are drawn open or closed, moving over a few seconds when the bit changes.

Models are drawn within 5 km, where updates come at 10 Hz, at most the 64 nearest. The 10 nearest within 150 km have their name and distance over the view when they are on it.

### Start

A lobby lies over the whole view, without a backdrop.

1. It shows how many players are on, the visitor included, and the 10 closest to the chosen airfield (`GET /lobby`, every 3 s). The player gives a name and joins. If the relay cannot be reached or refuses, they can fly alone.
2. The player picks a plane, which turns in a small picture, its landing gear, an airfield and a start on the runway or in the air. Airfields that do not suit are greyed out.

| Plane | May start from |
|---|---|
| `kestrel` | any land, snow and ice strips included |
| `osprey` | water |
| `lynx` | snow and ice |
| `veyra`, `torren` | long fields on land (at least `LONG`, from `airfields-shared.ts`) that are not snow |
| `torrenpolar` | the long snow field with its skis down; on its wheels, as `torren` |

Changing between wheels, skis and floats changes the plane's ID, which the client sends as a new choice of plane.

### Player list

Bottom right: players on the server (from the relay), then up to 10 of the nearest within 150 km, each with name and distance.

## Relay

A Go server on [Pion](https://github.com/pion/webrtc), in `games/bushwhacker/relay/`. A browser connects to it, not to other players. A WebSocket relay would be simpler to host, but WebRTC data channels can drop a late update instead of holding back the ones behind it.

### Connecting

The browser makes an offer with two data channels, waits for its ICE candidates to be gathered, and sends it as `POST /offer` with the body `{"type":"offer","sdp":"…"}`. The reply is the answer in the same form. There is no TURN server, so a network that blocks UDP cannot join.

| Channel | Options | Carries |
|---|---|---|
| `control` | ordered, reliable | JSON |
| `state` | `ordered: false`, `maxRetransmits: 0` | binary |

### Control messages

| From | Message |
|---|---|
| client | `{"type":"join","name":"Ada"}`, once, first |
| client | `{"type":"plane","plane":"kestrel"}`, after `welcome`: at first, on each change, and every 10 s, as the relay drops who is silent for 30 s |
| server | `{"type":"welcome","id":17,"players":42}` |
| server | `{"type":"error","reason":"…"}`, then it closes |
| server | `{"type":"enter","players":[{"id":3,"name":"Bo","plane":"lynx"}]}`: now near you, or near you and now in another plane |
| server | `{"type":"leave","ids":[3]}`: gone, or no longer near |
| server | `{"type":"count","players":43}`, every 2 s |
| server | `{"type":"world",…}`, after `welcome` and on every change: see below |

`plane` is `kestrel`, `osprey`, `lynx`, `veyra`, `torren` or `torrenpolar`. States sent before a plane is chosen are dropped.

A name has 1 to 24 characters and no control characters. The relay refuses names with a blocked word (`names.go`), also with digits or signs for letters, letters repeated or set apart. It is a basic check, in the relay alone so that no browser can skip it.

### Clock, weather and planes

The relay is the authority for what everyone shares, and sends all of it each time:

```json
{"type":"world","now":1798590000000,
 "clock":{"time":-10582,"at":1798590000000,"rate":48.132},
 "weather":{"seed":0,"humidity":-0.2,"temperature":0,"stability":0.3,"wind":0.35,"speed":1,"paused":false,"time":0,"at":1798590000000},
 "disabled":["veyra"]}
```

`now`, and each `at`, is the server's time in Unix milliseconds. With `serverNow` the browser's estimate of it:

- Sim time, the engine's `sim.time`, is `clock.time + (serverNow - clock.at) / 1000 * clock.rate`. Only the sun, moon and sky follow `rate`; flight, waves and weather run at real speed.
- The weather's time is `weather.time + (serverNow - weather.at) / 1000 * speed`, with a speed of 0 when paused.

A choice of a plane in `disabled` is ignored, unless it is the plane the player has: one who flies it finishes the flight.

The defaults are a day of 30 minutes, from 10:00 at Alder Field (sim time -10582) when the relay starts, and the weather of the game's world. They are changed through the [REST API](../reference/bushwhacker-api.md), and nothing outlives a restart. A solo flight ignores them.

### Lobby

`GET /lobby?x=…&y=…&z=…&except=17` answers without a connection. `x`, `y` and `z` are a place in surface axes, metres; `except` leaves out the player with that id.

```json
{"players":43,"nearest":[{"id":3,"name":"Bo","plane":"lynx","distance":1204.5},{"id":9,"name":"Di","plane":"","distance":null}]}
```

`nearest` has at most 10. Those who have not flown yet have no distance and come last; `plane` is empty until chosen. Anyone can read these names.

### State packet

Little-endian, 23 bytes, client to server at 10 Hz.

| Offset | Field | Type | Unit |
|---|---|---|---|
| 0 | sequence | u16 | the sender's clock in 0.1 s, wraps; older ones are dropped |
| 2 | x, y, z | 3 × i32 | cm, surface axes |
| 14 | roll, pitch, yaw | 3 × i16 | π/32768 rad |
| 20 | speed | u16 | 0.1 m/s |
| 22 | lamps | u8 | bits: 0 navigation, 1 strobe, 2 taxi, 3 landing, 4 gear down, 5 skis down, 6 ramp open |

The client sends one packet for each tick of its clock, `floor(milliseconds / 100)`, with the position the plane had at the tick itself, between the two frames about it. A receiver can so take the sequence as the time of the state. The relay drops a sequence that is not newer than the last, unless the last came more than a second ago: after a long sleep of a tab, 16 bits no longer tell which is newer.

The relay copies `lamps` as it is.

The fields are wide enough for every aircraft: the speed reaches 6,553 m/s (the Veyra cruises at about 217 m/s), and the relay accepts positions up to 200 km above sea level (the Veyra's ceiling is about 13 km).

Attitude is against east, north and up at the plane: yaw is the heading, clockwise from north; pitch is positive nose up; roll is positive right wing down.

Server to client, a datagram holds one or more records of 25 bytes, each a u16 player id followed by that player's 23 bytes. No datagram is over 1150 bytes (46 records).

### Who gets what

Every 100 ms, for each player:

| Other planes | Sent |
|---|---|
| The nearest 32 within 5 km | 10 Hz |
| Others within 150 km | 1 Hz |
| Beyond 150 km, or past the nearest 256 | not at all |

Only new state is sent. A spatial grid finds neighbours, so a player's traffic follows how crowded their area is, not how many are on the server.

### Traffic

Payload alone, without the roughly 80 to 100 bytes of headers on each datagram.

| Case | Down, each player | Out of the server |
|---|---|---|
| 32 near at 10 Hz, 224 at 1 Hz | about 14 KB/s | about 340 Mbit/s for 3,000 players |

Upload is 230 bytes/s for each player. These are worked out, not measured: nothing has been load-tested with thousands of clients.

### Watching it

Players use port 8080, where the REST API is too, behind a password. A second port, 9090, holds the names of who is playing and the metrics, and is meant to stay inside the cluster. Both are described in [Run the Bushwhacker relay](../how-to/run-the-bushwhacker-relay.md).

## Order of work

1. Relay server and image. Done.
2. The other players' planes, instanced. Done.
3. The game: the list in flight, editor off. The lobby, joining, sending and receiving are done.
4. A load test with simulated players, then more airfields.
