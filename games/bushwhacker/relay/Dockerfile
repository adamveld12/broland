FROM --platform=$BUILDPLATFORM golang:1.27.3-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /relay .

# Nothing else is needed: the relay makes no outbound TLS connections.
FROM scratch
COPY --from=build /relay /relay
USER 65532:65532
EXPOSE 8080 9090 50000/udp
ENTRYPOINT ["/relay"]
