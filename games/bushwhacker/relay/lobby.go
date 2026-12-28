package main

import (
	"cmp"
	"encoding/json"
	"math"
	"net/http"
	"slices"
	"strconv"
)

// lobbySize is how many players the lobby lists.
const lobbySize = 10

type lobbyResponse struct {
	Players int           `json:"players"`
	Nearest []lobbyPlayer `json:"nearest"`
}

type lobbyPlayer struct {
	ID    uint16 `json:"id"`
	Name  string `json:"name"`
	Plane string `json:"plane"` // "" until chosen
	// Metres in a straight line; null until the player's first state.
	Distance *float64 `json:"distance"`
}

// nearestTo lists the players closest to a place, those with no position last,
// and leaves out the player with the id `except`.
func (w *world) nearestTo(place [3]float64, except uint16) lobbyResponse {
	w.mu.Lock()
	defer w.mu.Unlock()
	found := make([]candidate, 0, len(w.players))
	for id, pl := range w.players {
		if id == except {
			continue
		}
		d2 := math.Inf(1)
		if pl.version > 0 {
			x, y, z := pl.pos[0]-place[0], pl.pos[1]-place[1], pl.pos[2]-place[2]
			d2 = x*x + y*y + z*z
		}
		found = append(found, candidate{d2, int32(id)})
	}
	if len(found) > lobbySize {
		nearest(found, lobbySize)
		found = found[:lobbySize]
	}
	slices.SortFunc(found, func(a, b candidate) int { return cmp.Or(cmp.Compare(a.d2, b.d2), cmp.Compare(a.index, b.index)) })

	reply := lobbyResponse{Players: len(w.players), Nearest: make([]lobbyPlayer, len(found))}
	for i, c := range found {
		pl := w.players[uint16(c.index)]
		reply.Nearest[i] = lobbyPlayer{ID: pl.id, Name: pl.name, Plane: pl.plane}
		if pl.version > 0 {
			distance := math.Sqrt(c.d2)
			reply.Nearest[i].Distance = &distance
		}
	}
	return reply
}

// lobby answers GET /lobby?x=&y=&z=&except=, for a browser that has not joined
// too: how many are on, and who is closest to a place in surface axes, metres.
func (s *server) lobby(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	var place [3]float64
	for i, name := range []string{"x", "y", "z"} {
		v, err := strconv.ParseFloat(query.Get(name), 64)
		if err != nil || !(math.Abs(v) < 1e9) {
			http.Error(w, "x, y and z must be metres", http.StatusBadRequest)
			return
		}
		place[i] = v
	}
	// Without a valid id it is 0, which no player has.
	except, _ := strconv.ParseUint(query.Get("except"), 10, 16)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(s.world.nearestTo(place, uint16(except)))
}
