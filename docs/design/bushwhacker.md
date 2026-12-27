# Bushwhacker

A multiplayer version of the bush planes example. Status: the relay server (`relay/`) is built; the game (`examples/bushwhacker/`) is not.

## Goals

- Hundreds to a few thousand players in one shared world.
- A name at the start, then fly: no accounts and no rooms.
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

A new folder, `examples/bushwhacker/`, which imports the flight, camera, rigging and HUD modules of `examples/bush-planes/` rather than copying them. The engine does not change.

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

Built from the same GLB files when they load, with no new artwork:

- **Body:** fuselage, wings, control surfaces at neutral, wheels or skis, merged into one mesh. No cockpit gauges, instrument panel, stick or throttle. The Kestrel's wheels (46% of its 7,300 triangles) are replaced by plain ones.
- **Propeller:** one mesh, spun at a rate guessed from airspeed.
- **Lamps:** one mesh, each lamp lit by its bit.

Each plane type is drawn with three instanced draws, nine in all, however many planes there are. A plane's instance holds its placement, propeller angle and lamp bits: under 100 bytes. `examples/shared/model.ts` has no instancing today; this adds it.

Models are drawn out to about 1 km. Beyond that a plane of 10 m is a few pixels, and gets a marker.

### Start

1. The player gives a name (1 to 24 characters) and picks a plane.
2. The game picks an airfield at random among the six within 150 km of Alder Field, so that a new player has company.

`airfields.json` holds 23 airfields, 9 of them with no other within 150 km. More are to be added in the clusters before the random choice widens: add them to the JSON and run `airfields.ts`.

### Player list

Bottom right: players on the server (from the relay), then up to 10 of the nearest within 150 km, each with name and distance.

## Relay

A Go server on [Pion](https://github.com/pion/webrtc), in `relay/`. A browser connects to it, not to other players. A WebSocket relay would be simpler to host, but WebRTC data channels can drop a late update instead of holding back the ones behind it.

### Connecting

The browser makes an offer with two data channels, waits for its ICE candidates to be gathered, and sends it as `POST /offer` with the body `{"type":"offer","sdp":"…"}`. The reply is the answer in the same form. There is no TURN server, so a network that blocks UDP cannot join.

| Channel | Options | Carries |
|---|---|---|
| `control` | ordered, reliable | JSON |
| `state` | `ordered: false`, `maxRetransmits: 0` | binary |

### Control messages

| From | Message |
|---|---|
| client | `{"type":"join","name":"Ada","plane":"kestrel"}`, once, first |
| server | `{"type":"welcome","id":17,"players":42}` |
| server | `{"type":"error","reason":"…"}`, then it closes |
| server | `{"type":"enter","players":[{"id":3,"name":"Bo","plane":"lynx"}]}`: now near you |
| server | `{"type":"leave","ids":[3]}`: gone, or no longer near |
| server | `{"type":"count","players":43}`, every 2 s |

`plane` is `kestrel`, `osprey` or `lynx`.

### State packet

Little-endian, 23 bytes, client to server at 10 Hz.

| Offset | Field | Type | Unit |
|---|---|---|---|
| 0 | sequence | u16 | wraps; older ones are dropped |
| 2 | x, y, z | 3 × i32 | cm, surface axes |
| 14 | roll, pitch, yaw | 3 × i16 | π/32768 rad |
| 20 | speed | u16 | 0.1 m/s |
| 22 | lamps | u8 | bits: 0 navigation, 1 strobe, 2 taxi, 3 landing |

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
2. Instancing in `examples/shared/model.ts` and the simplified planes.
3. The game: entities, joining, sending and receiving, the list, random start, editor off.
4. A load test with simulated players, then more airfields.
