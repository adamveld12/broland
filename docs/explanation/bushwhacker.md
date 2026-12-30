# Bushwhacker: flying together

Bushwhacker is a planned multiplayer version of the [bush plane game](../tutorials/bush-planes.md): hundreds to a few thousand players in one world, who give a name, pick one of the six aircraft and fly. **The [relay server](../../games/bushwhacker/relay/README.md) and the game's lobby exist**: you can join, see who is closest and fly, and see the others' planes with their names. This page says how it is all meant to work. The full protocol is in [the design](../design/bushwhacker.md).

## Each browser flies only its own plane

The game runs flight for the player's own plane and receives the others' position, attitude, speed and lamps. Other planes are drawn a moment in the past, moving between the states received, and use none of the engine's probes. Their models are merged, without cockpits' controls, and instanced, so that their number costs few draw calls. Parts that others can see change, such as retracting gear, skis and the transports' cargo ramp, stay separate.

There are no plane collisions, accounts or rooms. The editor is off, so that everyone flies the same world. All who have joined share one time of day, weather and wind, which the relay keeps: they start at ten in the morning with the usual fair weather, and a day takes 30 minutes, while the waves, the weather and the flight run at real speed. Whoever runs the relay can [change them, shorten the day and take planes out of the picker](../how-to/run-the-bushwhacker-relay.md); a plane taken out in flight finishes its flight. Flying alone keeps a sky of its own, and can choose its weather; it is not saved. Nothing prevents cheating: the relay checks the shape and rate of packets, not whether a flight is possible.

## Why a relay over WebRTC

A browser connects to the relay, not to other players, so its upload does not grow with the number of players. A WebSocket server would be simpler to host, but it delivers in order: one lost packet holds back every later one. A WebRTC data channel can drop a late update instead. Each connection has two: a reliable one for joining, names and who is near, and an unreliable one for states of 23 bytes, ten times a second.

The price is that a network that blocks UDP cannot join, as there is no TURN server.

## Anyone can see who is on

The lobby shows the number of players and the names, planes and distances of the 10 closest before you join, so the relay answers that to anyone who asks.

## Nearby planes matter most

The relay sends each player only what they could make use of:

| Other planes | Sent |
|---|---|
| The nearest 32 within 5 km | 10 times a second |
| Others within 150 km | Once a second |
| Farther, or past the nearest 256 | Not at all |

So a player's traffic follows how crowded their area is, not how many are on the server. In the worst case, 256 planes around one player, that is about 14 KB/s of payload down. For 3,000 such players the server would send about 340 Mbit/s. These figures are worked out; nothing has been load-tested with thousands of clients.

## One server, in memory

The relay holds all players in memory, so there is one copy of it, and a restart disconnects everyone. It logs each join and leave, which keeps the history past a restart. Operating it is covered in [Run the Bushwhacker relay](../how-to/run-the-bushwhacker-relay.md).
