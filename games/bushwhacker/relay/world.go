package main

import (
	"encoding/binary"
	"log/slog"
	"math"
	"slices"
	"sync"
	"time"
)

const (
	stateSize  = 23
	recordSize = 2 + stateSize

	// Terra's radius: src/bodies/home.ts (TERRA.radius).
	planetRadius = 6_360_000.0
	// Positions further below or above the datum than this are not a plane's.
	maxBelow = 12_000.0
	maxAbove = 200_000.0

	sessionHistory = 1000
	// A sequence is a clock of 0.1 s. After this long without a state, any is newer
	// than the last: a background tab can be quiet for half of what 16 bits count.
	staleFor = time.Second
)

// The aircraft IDs of games/bushwhacker/client/assets.
var planes = [...]string{"kestrel", "osprey", "lynx", "veyra", "torren", "torrenpolar"}

func planeIndex(plane string) int { return slices.Index(planes[:], plane) }

type player struct {
	id       uint16
	name     string
	joinedAt time.Time
	peer     *peer

	// Guarded by world.mu. plane is "" until the player chooses one; version counts accepted states, 0 before the first.
	plane   string
	version uint64
	record  [recordSize]byte // the id and the last state
	updated time.Time        // when it came
	pos     [3]float64       // metres, surface axes
	speed   float64          // metres a second

	// Owned by the tick: who this player has been told is near.
	seen map[uint16]*sighting
}

type sighting struct {
	plane string // as last told
	sent  uint64 // version last sent
	tick  uint64 // when last in range
}

type session struct {
	Name            string    `json:"name"`
	Plane           string    `json:"plane"`
	JoinedAt        time.Time `json:"joinedAt"`
	LeftAt          time.Time `json:"leftAt"`
	DurationSeconds float64   `json:"durationSeconds"`
	Reason          string    `json:"reason"`
}

type world struct {
	max     int
	metrics *metrics
	started time.Time

	mu       sync.Mutex
	players  map[uint16]*player
	lastID   uint16
	peak     int
	joins    uint64
	sessions []session // a ring once full
	oldest   int
	shared   shared
}

func newWorld(max int, m *metrics) *world {
	started := time.Now()
	return &world{max: max, metrics: m, started: started, players: make(map[uint16]*player),
		shared: shared{clock: defaultClock(started), weather: defaultWeatherState(started)}}
}

// join adds a player and welcomes them, or returns nil if there is no room.
func (w *world) join(p *peer, name string) *player {
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.players) >= w.max {
		return nil
	}
	// Ids count up, so that one is not given out again soon after it is freed.
	for {
		w.lastID++
		if _, used := w.players[w.lastID]; !used && w.lastID != 0 {
			break
		}
	}
	pl := &player{id: w.lastID, name: name, joinedAt: time.Now().UTC(), peer: p,
		seen: make(map[uint16]*sighting)}
	binary.LittleEndian.PutUint16(pl.record[:], pl.id)
	w.players[pl.id] = pl
	w.peak = max(w.peak, len(w.players))
	w.joins++
	w.metrics.joined()
	// Sent under the lock so that no tick can write to this player first.
	p.send(welcomeMessage{Type: "welcome", ID: pl.id, Players: len(w.players)})
	p.send(w.message())
	slog.Info("join", "id", pl.id, "name", name, "players", len(w.players))
	return pl
}

func (w *world) choose(pl *player, plane string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	// A player who flies a plane that has since been disabled keeps it.
	if w.shared.disabled[planeIndex(plane)] && pl.plane != plane {
		return
	}
	pl.plane = plane
}

func (w *world) leave(pl *player, reason string) {
	now := time.Now().UTC()
	duration := now.Sub(pl.joinedAt).Seconds()

	w.mu.Lock()
	delete(w.players, pl.id)
	s := session{Name: pl.name, Plane: pl.plane, JoinedAt: pl.joinedAt, LeftAt: now, DurationSeconds: duration, Reason: reason}
	if len(w.sessions) < sessionHistory {
		w.sessions = append(w.sessions, s)
	} else {
		w.sessions[w.oldest] = s
		w.oldest = (w.oldest + 1) % sessionHistory
	}
	count := len(w.players)
	w.mu.Unlock()

	w.metrics.left(reason, duration)
	slog.Info("leave", "id", pl.id, "name", pl.name, "plane", s.Plane, "reason", reason,
		"joinedAt", pl.joinedAt, "durationSeconds", duration, "players", count)
}

// update takes a state packet of stateSize bytes, and returns why it was
// dropped, or "".
func (w *world) update(pl *player, state []byte) string {
	var pos [3]float64
	for i := range pos {
		pos[i] = float64(int32(binary.LittleEndian.Uint32(state[2+4*i:]))) / 100
	}
	radius := math.Sqrt(pos[0]*pos[0] + pos[1]*pos[1] + pos[2]*pos[2])
	if radius < planetRadius-maxBelow || radius > planetRadius+maxAbove {
		return "position"
	}
	sequence := binary.LittleEndian.Uint16(state)

	w.mu.Lock()
	defer w.mu.Unlock()
	if pl.plane == "" {
		return "no_plane"
	}
	now := time.Now()
	if pl.version > 0 && now.Sub(pl.updated) < staleFor && int16(sequence-binary.LittleEndian.Uint16(pl.record[2:])) <= 0 {
		return "stale"
	}
	pl.version++
	pl.updated = now
	pl.pos = pos
	pl.speed = float64(binary.LittleEndian.Uint16(state[20:])) / 10
	copy(pl.record[2:], state)
	return ""
}
