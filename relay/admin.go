package main

import (
	"cmp"
	"encoding/json"
	"math"
	"net/http"
	"slices"
	"time"
)

type statsResponse struct {
	StartedAt     time.Time `json:"startedAt"`
	UptimeSeconds float64   `json:"uptimeSeconds"`
	Players       int       `json:"players"`
	PeakPlayers   int       `json:"peakPlayers"`
	JoinsTotal    uint64    `json:"joinsTotal"`
	MaxPlayers    int       `json:"maxPlayers"`
}

type playerResponse struct {
	ID               uint16    `json:"id"`
	Name             string    `json:"name"`
	Plane            string    `json:"plane"`
	JoinedAt         time.Time `json:"joinedAt"`
	ConnectedSeconds float64   `json:"connectedSeconds"`
	LastSeenAt       time.Time `json:"lastSeenAt"`
	// Null until the player's first state.
	Lat            *float64 `json:"lat"`
	Lon            *float64 `json:"lon"`
	AltitudeMeters *float64 `json:"altitudeMeters"`
	SpeedMps       *float64 `json:"speedMps"`
}

// geographic turns surface axes into degrees and metres above the datum, as
// the engine does: x is at longitude 0, y at 90° east, z at the north pole
// (src/globe.ts, and geographic() in src/sim/index.ts).
func geographic(pos [3]float64) (lat, lon, altitude float64) {
	radius := math.Sqrt(pos[0]*pos[0] + pos[1]*pos[1] + pos[2]*pos[2])
	return math.Asin(pos[2]/radius) * 180 / math.Pi, math.Atan2(pos[1], pos[0]) * 180 / math.Pi, radius - planetRadius
}

func (w *world) stats() statsResponse {
	w.mu.Lock()
	defer w.mu.Unlock()
	return statsResponse{
		StartedAt:     w.started.UTC(),
		UptimeSeconds: time.Since(w.started).Seconds(),
		Players:       len(w.players),
		PeakPlayers:   w.peak,
		JoinsTotal:    w.joins,
		MaxPlayers:    w.max,
	}
}

func (w *world) list() []playerResponse {
	now := time.Now()
	w.mu.Lock()
	list := make([]playerResponse, 0, len(w.players))
	for _, pl := range w.players {
		r := playerResponse{
			ID: pl.id, Name: pl.name, Plane: pl.plane, JoinedAt: pl.joinedAt,
			ConnectedSeconds: now.Sub(pl.joinedAt).Seconds(),
			LastSeenAt:       time.Unix(0, pl.peer.lastSeen.Load()).UTC(),
		}
		if pl.version > 0 {
			lat, lon, altitude := geographic(pl.pos)
			speed := pl.speed
			r.Lat, r.Lon, r.AltitudeMeters, r.SpeedMps = &lat, &lon, &altitude, &speed
		}
		list = append(list, r)
	}
	w.mu.Unlock()
	slices.SortFunc(list, func(a, b playerResponse) int { return cmp.Compare(a.ID, b.ID) })
	return list
}

// ended lists the sessions that are over, oldest first.
func (w *world) ended() []session {
	w.mu.Lock()
	defer w.mu.Unlock()
	list := make([]session, 0, len(w.sessions))
	list = append(list, w.sessions[w.oldest:]...)
	return append(list, w.sessions[:w.oldest]...)
}

// adminHandler has no authentication and shows names: keep its port private.
func (s *server) adminHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.Handle("GET /metrics", s.metrics.handler)
	mux.HandleFunc("GET /api/stats", serveJSON(s.world.stats))
	mux.HandleFunc("GET /api/players", serveJSON(s.world.list))
	mux.HandleFunc("GET /api/sessions", serveJSON(s.world.ended))
	return mux
}

func serveJSON[T any](get func() T) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(get())
	}
}
