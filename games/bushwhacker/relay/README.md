# Bushwhacker relay

The multiplayer server for Bushwhacker: browsers connect over WebRTC data channels, and it passes each player's state to the players near them. The game is not built yet.

```sh
mise install
go run .
```

[Run the Bushwhacker relay](../../../docs/how-to/run-the-bushwhacker-relay.md) covers the image, settings, API, metrics and Kubernetes. The protocol is in [docs/design/bushwhacker.md](../../../docs/design/bushwhacker.md).
