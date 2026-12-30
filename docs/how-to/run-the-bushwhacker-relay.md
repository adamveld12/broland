# Run the Bushwhacker relay

Run the multiplayer server for [Bushwhacker](../explanation/bushwhacker.md), watch who is on it, and put it in a cluster. The game's lobby connects to it, and the game draws the other players' planes from it. The source is in [games/bushwhacker/relay/](../../games/bushwhacker/relay/README.md).

## Build and run the image

In the repository root:

```sh
docker build -t bushwhacker-relay -f games/bushwhacker/relay/Dockerfile .
docker run --rm -e PUBLIC_IP=127.0.0.1 \
  -p 8080:8080 -p 127.0.0.1:9090:9090 -p 50000:50000/udp \
  bushwhacker-relay
```

The image holds the game as well: <http://localhost:8080/> plays on this relay, with nothing to configure.

`PUBLIC_IP` is the address browsers send UDP to. Inside a container the relay sees only the container's address, so set it: `127.0.0.1` for a browser on the same machine, otherwise the machine's address.

Each change of the relay or the game on `main` is also pushed, for amd64 and arm64, as `git.vdhsn.com/adam/planet-engine/bushwhacker-relay`, tagged `latest` and `main-<commit time>-<commit>`: the Unix time of the commit and the first 12 characters of its hash, such as `main-1798430000-0123456789ab` (`.gitea/workflows/relay.yml`). Deploy the second: it says which build runs, and the newest has the greatest time. The workflow needs the repository secret `REGISTRY_TOKEN`: a personal access token of the package owner with write access to packages.

Colima 0.10.3 as installed by default forwards the TCP ports to the Mac but not the UDP one, so no browser can connect to the container. Use `go run` there, below.

To run it without a container, with the Go version named in `games/bushwhacker/relay/mise.toml`:

```sh
cd games/bushwhacker/relay
mise install
go run .
```

`curl localhost:8080/healthz` answers `ok`, and `curl 'localhost:8080/lobby?x=0&y=0&z=0'` tells who is on.

To have it serve the game too, build the game (`mise exec -- bun run example bushwhacker /tmp/bushwhacker` in the repository root) and start it with `WEB_DIR=/tmp/bushwhacker`. A page that the relay serves calls that relay. A copy served elsewhere uses `https://bushwhacker.vdhsn.com`, named in `games/bushwhacker/client/net.ts`; `?relay=http://localhost:8080` in its address uses another.

## Settings

All are environment variables.

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_ADDR` | `:8080` | Players: the game, `POST /offer`, `GET /lobby` and `/healthz`. With `ADMIN_SECRET`, `/admin/*` too |
| `ADMIN_ADDR` | `:9090` | Operators: `/api/*`, `/metrics` and `/healthz` |
| `UDP_PORT` | `50000` | The one UDP port for all players' data. Publish it under the same number |
| `PUBLIC_IP` | none | IPv4 address to give browsers instead of the machine's own |
| `ALLOWED_ORIGIN` | `*` | The web origin that may call `/offer`, `/lobby` and `/admin/*`, such as `https://example.org` |
| `MAX_PLAYERS` | `3000` | Joins beyond this are refused, up to 65535 |
| `ADMIN_SECRET` | none | Turns on the [REST API](../reference/bushwhacker-api.md) under `/admin/` and is its password. Without it `/admin/*` is 404 |
| `WEB_DIR` | none; `/web` in the image | A build of the game to serve at `/`, read into memory at start. Without it `/` is 404 |

A connection that has not joined within 10 s is closed, as is a player silent for 30 s. At most 512 connections can be waiting to join. The relay speaks IPv4 only.

## Set the time, weather and planes

Everyone who has joined has the same clock and weather: by default a day of 30 minutes, from 10:00 at Alder Field when the relay starts, and the usual weather of the game's world. Start the relay with `ADMIN_SECRET` to change them, the length of a day, the planes that may be chosen, or to apply a scenario:

```sh
ADMIN_SECRET=change-me go run .
curl -H 'Authorization: change-me' -d '{"timeOfDay":18.5,"secondsPerDay":3600}' localhost:8080/admin/clock
curl -H 'Authorization: change-me' -X POST localhost:8080/admin/scenarios/storm-alder
```

Nothing of this outlives a restart. All routes are in the [API reference](../reference/bushwhacker-api.md).

## See who is playing

The API is on the admin port. These replies are from a run with simulated players.

`GET /api/stats`:

```json
{"startedAt":"2026-12-27T08:08:24.067062Z","uptimeSeconds":13.041298959,"players":4,"peakPlayers":4,"joinsTotal":4,"maxPlayers":3000}
```

`GET /api/players` (two of the four shown). `plane` is empty until the player has chosen one. The position fields are `null` until a player has sent a first state. `lat` and `lon` are degrees as in the engine, and `altitudeMeters` is above sea level:

```json
[
  {"id":1,"name":"Ada","plane":"kestrel","joinedAt":"2026-12-27T08:08:25.939222Z","connectedSeconds":11.169378,"lastSeenAt":"2026-12-27T08:08:37.10769Z","lat":-34.89999997340704,"lon":-166.00000001881443,"altitudeMeters":299.98871896229684,"speedMps":42.3},
  {"id":2,"name":"Bo","plane":"lynx","joinedAt":"2026-12-27T08:08:25.993697Z","connectedSeconds":11.114903,"lastSeenAt":"2026-12-27T08:08:37.107705Z","lat":-34.89999993968834,"lon":-165.98901574659004,"altitudeMeters":299.99408449977636,"speedMps":42.3}
]
```

`GET /api/sessions`, the last 1000 that ended, oldest first:

```json
[
  {"name":"Bo","plane":"lynx","joinedAt":"2026-12-27T08:08:25.993697Z","leftAt":"2026-12-27T08:08:41.11125Z","durationSeconds":15.117553,"reason":"left"},
  {"name":"Cy","plane":"osprey","joinedAt":"2026-12-27T08:08:26.048687Z","leftAt":"2026-12-27T08:09:39.069986Z","durationSeconds":73.021299,"reason":"timeout"}
]
```

| `reason` | The player |
|---|---|
| `left` | closed the connection |
| `ice_failed` | stopped answering, as when a network drops; noticed after about 30 s |
| `timeout` | sent nothing for 30 s |
| `shutdown` | was on when the relay stopped |
| `protocol` | broke the protocol |
| `slow` | could not keep up with control messages |

The list is in memory and is lost on a restart. The log is not: each join and leave is one JSON line on standard output.

```json
{"time":"2026-12-27T02:08:41.111272-06:00","level":"INFO","msg":"leave","id":2,"name":"Bo","plane":"lynx","reason":"left","joinedAt":"2026-12-27T08:08:25.993697Z","durationSeconds":15.117553,"players":3}
```

## Collect metrics

Point Prometheus at the admin port:

```yaml
scrape_configs:
  - job_name: bushwhacker
    static_configs:
      - targets: ["bushwhacker-relay:9090"]
```

| Metric | Meaning |
|---|---|
| `bushwhacker_players` | Connected now |
| `bushwhacker_players_by_plane{plane}` | Connected now, by plane |
| `bushwhacker_player_session_seconds{id,name,plane}` | One series for each connected player: how long they have been on. It ends when they leave |
| `bushwhacker_joins_total`, `bushwhacker_leaves_total{reason}` | Joins and leaves |
| `bushwhacker_session_duration_seconds` | Histogram of ended sessions |
| `bushwhacker_packets_total{direction,channel}`, `bushwhacker_payload_bytes_total{direction,channel}` | Data channel messages and their bytes, without headers |
| `bushwhacker_dropped_packets_total{reason}` | States refused (`length`, `rate`, `position`, `stale`, `not_joined`, `no_plane`) or not sent (`backpressure`, `control_backpressure`, `send_error`) |
| `bushwhacker_tick_duration_seconds` | Histogram of the time each tick takes; a tick is due every 0.1 s |

The usual `go_*` and `process_*` metrics are there too.

The per-player series let Prometheus answer who was on and for how long, after the relay has forgotten:

```promql
max by (name, plane, id) (max_over_time(bushwhacker_player_session_seconds[1d]))
```

Ids start again from 1 after a restart. Each player adds a series, so with many visitors this metric is what fills your storage; drop it with a relabelling rule if you do not want it.

## Put it in Kubernetes

- **One replica.** All state is in memory, and two copies would not see each other's players. Use the `Recreate` strategy. A restart disconnects everyone.
- **UDP.** Expose `UDP_PORT` with a `LoadBalancer` service (`protocol: UDP`, `externalTrafficPolicy: Local`) or a `hostPort`, and set `PUBLIC_IP` to the load balancer's or node's external address. There is no TURN server, so browsers must be able to reach that port.
- **HTTPS.** Browsers run the game only over HTTPS or from `localhost`, and a page served over HTTPS calls `/offer` only over HTTPS: put an ingress or a proxy with a certificate in front of port 8080. To let only one page served elsewhere use the relay, set `ALLOWED_ORIGIN` to its origin; the game that the relay serves needs no setting. The UDP traffic is encrypted by WebRTC and does not pass through the ingress.
- **The secret.** Give `ADMIN_SECRET` from a `Secret`, long and random. The API is on the public port, so use it over HTTPS.
- **Keep 9090 private.** It has no authentication and shows players' names. Give it no ingress and no load balancer.
- **Probes.** `GET /healthz` on either port. It answers 503 while the relay shuts down.

## See also

[Bushwhacker: flying together](../explanation/bushwhacker.md), [the protocol](../design/bushwhacker.md)
