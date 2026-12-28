# Bushwhacker

A multiplayer version of the bush plane game. Status: the relay server (`games/bushwhacker/relay/`) is built. The client (`games/bushwhacker/client/`) has the lobby, joins and sends its own plane's state; it does not draw other players' planes yet.

## Goals

- Hundreds to a few thousand players in one shared world.
- A name at the start, then fly: no accounts and no rooms.
- The six aircraft of the bush plane game: `kestrel`, `osprey`, `lynx`, `veyra`, `torren` and `torrenpolar`.
- Positions, attitude, speed and lamps over UDP, as few bytes and packets as is practical.
- A list at the bottom right: the number of players, and the 10 nearest within 150 km.

## Not goals

- Plane collisions.
- The world editor: it is disabled, so that everyone flies the same world.
- Shared time of day, weather or wind. Each browser has its own.
- Preventing cheating. The relay checks the shape and rate of packets, not whether a flight is possible.

## Parts

```mermaid
flowchart LR
  accTitle: The parts of Bushwhacker
  K[Flight kit, own plane only] --> E[bitECS entities]
  E <-->|state, control| R[Relay server]
  E --> D[Instanced models]
  E --> L[Player list]
  R --> A[HTTP API and metrics]
```

### Game

It is built in `games/bushwhacker/client/`, on the flight, camera, rigging and HUD modules that are there. The engine does not change.

Every plane is a [bitECS](https://github.com/NateTheGreatt/bitECS) entity. Positions are in `Float64Array`s: they are metres from the planet's centre, which 32 bits hold only to about half a metre.

| Component | Own plane | Other planes |
|---|---|---|
| Position, attitude, speed, lamps | from the flight kit | from the relay |
| Player: id, name, plane type | yes | yes |
| Snapshots, to move between | no | yes |
| Full model and cockpit | yes | no |
| Simplified, instanced model | no | yes |

Only the own plane runs the kit, so other planes use none of the engine's 128 probe points.

Systems, in order each frame: receive, move other planes between their snapshots, fly the own plane, send, draw, update the list (a few times a second).

Other planes are drawn 150 ms in the past when their updates come at 10 Hz. At 1 Hz they are beyond 5 km, where they are carried forward along the line of their last two positions.

### Other players' planes

To be built from the same GLB files when they load, with no new artwork. Cockpits, instrument panels and controls are left out, and control surfaces stay at neutral. Parts that move or can be hidden are meshes of their own; everything else is merged into a body.

| Plane | Instanced meshes | Draws | Exterior triangles, full model |
|---|---|---|---|
| `kestrel`, `osprey`, `lynx` | one body, propeller and lamps for all three, from `tandem.glb`; wheels, floats and skis, one each | 6 | 10,162 / 9,998 / 9,734 |
| `veyra` | body with both fans still, landing gear, lamps | 3 | 9,668 |
| `torren` | body, landing gear, propellers (four instances a plane), ramp, cargo door, lamps | 6 | 10,400 |
| `torrenpolar` | as `torren`, with eight-blade propellers, and skis | 7 | 10,960 |

That is 22 draws at most, however many planes there are. The triangle counts are from [MESH-BUDGET.md](../../games/bushwhacker/client/assets/MESH-BUDGET.md) and include gear, propellers or fans, glass and lamps; 100 planes drawn at once are about a million triangles. A plane's instance holds its placement, propeller angle and lamp bits: under 100 bytes. `examples/shared/model.ts` has no instancing today; this adds it.

- **Propellers** spin at a rate guessed from airspeed. The Veyra's fans are not turned.
- **Landing gear** of `veyra` and the transports is hidden when retracted, and so are the skis.
- **Ramp and cargo door** of the transports are drawn open or closed, moving over a few seconds when the bit changes.

Models are drawn out to about 1 km for the planes of about 10 m, and farther for the 40 m transports, up to the 5 km within which updates come at 10 Hz. Beyond that a plane gets a marker.

### Start

A lobby lies over the whole view, without a backdrop.

1. It shows how many players are on, the visitor included, and the 10 closest to the chosen airfield (`GET /lobby`, every 3 s). The player gives a name and joins. If the relay cannot be reached or refuses, they can fly alone.
2. The player picks a plane, which turns in a small picture, its landing gear, an airfield and a start on the runway or in the air. Airfields that do not suit are greyed out.

| Plane | May start from |
|---|---|
| `kestrel` | any land, snow included |
| `osprey` | water |
| `lynx` | snow |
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
| client | `{"type":"plane","plane":"kestrel"}`, after `welcome`: at first, on each change, and every 20 s, as the relay drops who is silent for a minute |
| server | `{"type":"welcome","id":17,"players":42}` |
| server | `{"type":"error","reason":"…"}`, then it closes |
| server | `{"type":"enter","players":[{"id":3,"name":"Bo","plane":"lynx"}]}`: now near you, or near you and now in another plane |
| server | `{"type":"leave","ids":[3]}`: gone, or no longer near |
| server | `{"type":"count","players":43}`, every 2 s |

`plane` is `kestrel`, `osprey`, `lynx`, `veyra`, `torren` or `torrenpolar`. States sent before a plane is chosen are dropped.

A name has 1 to 24 characters and no control characters. The relay refuses names with a blocked word (`names.go`), also with digits or signs for letters, letters repeated or set apart. It is a basic check, in the relay alone so that no browser can skip it.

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
| 0 | sequence | u16 | wraps; older ones are dropped |
| 2 | x, y, z | 3 × i32 | cm, surface axes |
| 14 | roll, pitch, yaw | 3 × i16 | π/32768 rad |
| 20 | speed | u16 | 0.1 m/s |
| 22 | lamps | u8 | bits: 0 navigation, 1 strobe, 2 taxi, 3 landing |

The relay copies `lamps` as it is. For gear, skis and ramp the game uses the free bits: 4 gear down, 5 skis down, 6 ramp open. The packet and the relay need nothing new for this.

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

Players use port 8080. A second port, 9090, holds the names of who is playing and the metrics, and is meant to stay inside the cluster. Both are described in [Run the Bushwhacker relay](../how-to/run-the-bushwhacker-relay.md).

## Order of work

1. Relay server and image. Done.
2. Instancing in `examples/shared/model.ts` and the other players' planes.
3. The game: entities, receiving, the list in flight, editor off. The lobby, joining and sending are done.
4. A load test with simulated players, then more airfields.
