# Bushwhacker relay API

The relay holds the clock, the weather and the planes that may be chosen for everyone who has joined. This REST API, under `/admin/` on the public port (8080), changes them; every change reaches the players at once. A player who flies alone is not affected. Nothing outlives a restart.

## Authentication

Set the `ADMIN_SECRET` environment variable to turn the API on; without it every `/admin/` path answers 404. Send the secret as it is, or as a bearer token:

```sh
curl -H "Authorization: $ADMIN_SECRET" https://bushwhacker.example.org/admin/clock
curl -H "Authorization: Bearer $ADMIN_SECRET" -d '{"timeOfDay":18.5}' https://bushwhacker.example.org/admin/clock
```

A wrong or missing secret is 401. Use HTTPS: the secret is sent with each request.

Browsers may call the API from the origin in `ALLOWED_ORIGIN`: CORS allows the `Authorization` header and `GET`, `HEAD`, `POST`, `DELETE` and `OPTIONS`.

## Requests and errors

A `POST` body is one JSON object with any of the fields listed; those left out stay as they are. An unknown field, a wrong type or a value out of range is 400, and nothing changes. `POST` and `DELETE` answer with the new state. Errors are JSON:

```json
{"error":"wind must be from 0 to 3"}
```

## Clock

`GET`, `POST`, `DELETE /admin/clock`

```json
{"timestamp":-10582,"timeOfDay":10.004,"secondsPerDay":1800,"dayOfYear":0,"season":"spring"}
```

| Field | Meaning | `POST` accepts |
|---|---|---|
| `timestamp` | The engine's `sim.time`, seconds | -1e10 to 1e10 |
| `timeOfDay` | Local solar time at Alder Field, hours | 0 up to, not including, 24 |
| `secondsPerDay` | Real seconds from one midnight to the next, on average | 10 to 1e9 |
| `dayOfYear` | Days since the northern spring equinox, as the engine counts them (its Season slider shows one more) | whole, 0 to 364 |
| `season` | Of the northern hemisphere, a quarter of the year each from day 0 | `spring`, `summer`, `autumn`, `winter`: moves to the middle one of it, day 45, 136, 228 or 319 |

- A `POST` with several fields applies `timestamp`, then `dayOfYear` or `season` (not both), then `timeOfDay`.
- `dayOfYear` and `season` keep the time of day. As in the engine, the day reached can now and then be the one beside the day asked for; the reply says which.
- A turn of Terra against the stars takes 86,400 s of sim time, and the orbit adds to it: a day at real speed is about 86,637 s.
- `secondsPerDay` changes how fast the sun, moon and sky go, and so the calendar with them. Flight, waves and weather keep real speed.
- `DELETE` returns to the default: a day of 30 minutes (`secondsPerDay` 1800), from `timestamp` -10582 (10:00 at Alder Field) at the relay's start.

## Weather

`GET`, `POST`, `DELETE /admin/weather`

```json
{"seed":0,"humidity":-0.2,"temperature":0,"stability":0.3,"wind":0.35,"speed":1,"paused":false}
```

The fields are those of the engine's [Sky tab](weather.md):

| Field | `POST` accepts |
|---|---|
| `seed` | whole, 0 to 1,000,000: which storms and fronts |
| `humidity` | -1 (dry) to 1 (moist) |
| `temperature` | -10 to 10, °C against normal |
| `stability` | -1 (unstable) to 1 (stable) |
| `wind` | 0 to 3, times the normal strength |
| `speed` | 0.25 to 2, how fast the weather changes |
| `paused` | `true` or `false` |

The weather's own clock carries on through a `POST`. `DELETE` returns to the weather of the game's world, above, with its clock as if it had run since the relay started.

## Planes

`GET`, `POST`, `DELETE /admin/planes`

```sh
curl -H "Authorization: $ADMIN_SECRET" -d '{"planes":{"veyra":false}}' localhost:8080/admin/planes
```

```json
{"planes":{"kestrel":true,"lynx":true,"osprey":true,"torren":true,"torrenpolar":true,"veyra":false}}
```

`false` means that a plane cannot be chosen. A player already flying it finishes the flight, but cannot choose it again after changing to another. `DELETE` allows all.

## Scenarios

A scenario is a time and a weather prepared in advance, listed in [`scenarios.json`](../../games/bushwhacker/relay/scenarios.json) and built into the relay.

| Request | Does |
|---|---|
| `GET /admin/scenarios` | Lists them: `id`, `name`, `description`, `airfield` (where to see it), `clock` and `weather` |
| `HEAD /admin/scenarios` | The same, headers only |
| `POST /admin/scenarios/{id}` | Sets the clock's time and the whole weather, its clock too, and the length of a day if the scenario's `clock` has `secondsPerDay`; without it the length stays. The allowed planes stay. 404 for an unknown `id` |

`eclipse`, `dawn-alder` and `dusk-alder` set `secondsPerDay` to 86400, so that the sky takes its real time: the eclipse's middle comes 5 minutes after it is applied. The other scenarios keep the day length there is. `DELETE /admin/clock` returns to 1800.

The reply to a `POST` is `{"clock":…,"weather":…}`, as `GET` gives them. It needs no body.
