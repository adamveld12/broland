# Bushwhacker relay

The multiplayer server for Bushwhacker: browsers connect over WebRTC data channels, and it passes each player's state to the players near them. It also tells the game's lobby who is on, and its image serves the game itself at `/`.

```sh
mise install
go run .
```

With `WEB_DIR` set to a build of the game, it serves that too: in the repository root, `mise exec -- bun run example bushwhacker /tmp/bushwhacker`, then here `WEB_DIR=/tmp/bushwhacker go run .` and open <http://localhost:8080/>.

[Run the Bushwhacker relay](../../../docs/how-to/run-the-bushwhacker-relay.md) covers the image, settings, API, metrics and Kubernetes. The protocol is in [docs/design/bushwhacker.md](../../../docs/design/bushwhacker.md).
