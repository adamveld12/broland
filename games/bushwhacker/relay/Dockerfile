# The relay and the game it serves. The context is the repository root:
#   docker build -f games/bushwhacker/relay/Dockerfile .

# The game is the same for every architecture, so it is built once. Bun as in mise.toml.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.4-alpine AS game
WORKDIR /src
COPY . .
RUN bun run example bushwhacker /web

FROM --platform=$BUILDPLATFORM golang:1.27.3-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY games/bushwhacker/relay/go.mod games/bushwhacker/relay/go.sum ./
RUN go mod download
COPY games/bushwhacker/relay/*.go games/bushwhacker/relay/scenarios.json ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /relay .

# Nothing else is needed: the relay makes no outbound TLS connections.
FROM scratch
COPY --from=build /relay /relay
COPY --from=game /web /web
ENV WEB_DIR=/web
USER 65532:65532
EXPOSE 8080 9090 50000/udp
ENTRYPOINT ["/relay"]
