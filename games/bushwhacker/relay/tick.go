package main

import (
	"context"
	"math"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/webrtc/v4"
)

const (
	tickPeriod = 100 * time.Millisecond
	farEvery   = 10 // ticks between sends of planes that are not close
	countEvery = 20 // ticks between player counts

	nearRange = 5_000.0
	farRange  = 150_000.0
	maxFast   = 32
	maxSeen   = 256

	maxDatagram = 1150
	perDatagram = maxDatagram / recordSize

	// A peer with this much unsent is not keeping up.
	maxStateBuffered   = 32 << 10
	maxControlBuffered = 1 << 20

	cellSize  = 50_000.0
	cellReach = int32(farRange / cellSize)
)

type welcomeMessage struct {
	Type    string `json:"type"`
	ID      uint16 `json:"id"`
	Players int    `json:"players"`
}

type countMessage struct {
	Type    string `json:"type"`
	Players int    `json:"players"`
}

type entrant struct {
	ID    uint16 `json:"id"`
	Name  string `json:"name"`
	Plane string `json:"plane"`
}

type enterMessage struct {
	Type    string    `json:"type"`
	Players []entrant `json:"players"`
}

type leaveMessage struct {
	Type string   `json:"type"`
	IDs  []uint16 `json:"ids"`
}

// plane is a player as they were when the tick began.
type plane struct {
	player  *player
	kind    string
	pos     [3]float64
	version uint64
	record  [recordSize]byte
}

type cell [3]int32

func cellOf(pos [3]float64) cell {
	return cell{int32(math.Floor(pos[0] / cellSize)), int32(math.Floor(pos[1] / cellSize)), int32(math.Floor(pos[2] / cellSize))}
}

type candidate struct {
	d2    float64 // squared distance, metres
	index int32
}

// ticker holds what one tick is computed from, reused between ticks.
type ticker struct {
	tick    uint64
	planes  []plane
	grid    map[cell][]int32
	around  map[cell][]int32 // for each occupied cell, the planes within reach of it
	workers []*scratch
}

type scratch struct {
	near     []candidate
	datagram []byte
	enter    []entrant
	leave    []uint16
}

func (w *world) run(ctx context.Context) {
	t := &ticker{grid: make(map[cell][]int32), around: make(map[cell][]int32)}
	for range runtime.GOMAXPROCS(0) {
		t.workers = append(t.workers, &scratch{datagram: make([]byte, 0, maxDatagram)})
	}
	clock := time.NewTicker(tickPeriod)
	defer clock.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-clock.C:
			start := time.Now()
			w.step(t)
			w.metrics.ticked(time.Since(start))
		}
	}
}

func (w *world) step(t *ticker) {
	t.tick++
	var everyone []*peer
	var count int

	clear(t.planes) // drop references to players who have left
	t.planes = t.planes[:0]
	w.mu.Lock()
	count = len(w.players)
	for _, pl := range w.players {
		if t.tick%countEvery == 0 {
			everyone = append(everyone, pl.peer)
		}
		if pl.version > 0 {
			t.planes = append(t.planes, plane{player: pl, kind: pl.plane, pos: pl.pos, version: pl.version, record: pl.record})
		}
	}
	w.mu.Unlock()

	clear(t.grid)
	clear(t.around)
	for i := range t.planes {
		c := cellOf(t.planes[i].pos)
		t.grid[c] = append(t.grid[c], int32(i))
	}
	for c := range t.grid {
		var list []int32
		for x := c[0] - cellReach; x <= c[0]+cellReach; x++ {
			for y := c[1] - cellReach; y <= c[1]+cellReach; y++ {
				for z := c[2] - cellReach; z <= c[2]+cellReach; z++ {
					list = append(list, t.grid[cell{x, y, z}]...)
				}
			}
		}
		t.around[c] = list
	}

	var next atomic.Int32
	var wg sync.WaitGroup
	for _, s := range t.workers {
		wg.Go(func() {
			for i := int(next.Add(1)) - 1; i < len(t.planes); i = int(next.Add(1)) - 1 {
				w.serve(t, s, i)
			}
		})
	}
	wg.Wait()

	message := countMessage{Type: "count", Players: count}
	for _, p := range everyone {
		p.send(message)
	}
}

// serve tells one player who has come and gone near them, and sends the new
// states that are due.
func (w *world) serve(t *ticker, s *scratch, self int) {
	me := &t.planes[self]
	pl := me.player

	s.near = s.near[:0]
	for _, i := range t.around[cellOf(me.pos)] {
		if int(i) == self {
			continue
		}
		o := &t.planes[i].pos
		x, y, z := o[0]-me.pos[0], o[1]-me.pos[1], o[2]-me.pos[2]
		if d2 := x*x + y*y + z*z; d2 <= farRange*farRange {
			s.near = append(s.near, candidate{d2, i})
		}
	}
	near := s.near
	if len(near) > maxSeen {
		nearest(near, maxSeen)
		near = near[:maxSeen]
	}
	if len(near) > maxFast {
		nearest(near, maxFast)
	}

	dc := pl.peer.state.Load()
	sending := dc != nil && dc.ReadyState() == webrtc.DataChannelStateOpen
	if sending && dc.BufferedAmount() > maxStateBuffered {
		w.metrics.drop("backpressure")
		sending = false
	}
	// Staggered by player, so that the slow sends do not all fall in one tick.
	farTick := (t.tick+uint64(pl.id))%farEvery == 0

	s.enter, s.leave, s.datagram = s.enter[:0], s.leave[:0], s.datagram[:0]
	for n, c := range near {
		other := &t.planes[c.index]
		id := other.player.id
		seen := pl.seen[id]
		if seen == nil {
			seen = &sighting{}
			pl.seen[id] = seen
		}
		// Told again when the player changes planes.
		if seen.plane != other.kind {
			seen.plane = other.kind
			s.enter = append(s.enter, entrant{ID: id, Name: other.player.name, Plane: other.kind})
		}
		seen.tick = t.tick
		fast := n < maxFast && c.d2 <= nearRange*nearRange
		if sending && (fast || farTick) && seen.sent != other.version {
			seen.sent = other.version
			s.datagram = append(s.datagram, other.record[:]...)
		}
	}
	for id, seen := range pl.seen {
		if seen.tick != t.tick {
			delete(pl.seen, id)
			s.leave = append(s.leave, id)
		}
	}

	if len(s.leave) > 0 {
		pl.peer.send(leaveMessage{Type: "leave", IDs: s.leave})
	}
	if len(s.enter) > 0 {
		pl.peer.send(enterMessage{Type: "enter", Players: s.enter})
	}
	// Send copies what it is given, so the buffer can be used again.
	for data := s.datagram; len(data) > 0; {
		size := min(len(data), perDatagram*recordSize)
		if dc.Send(data[:size]) != nil {
			w.metrics.drop("send_error")
			break
		}
		w.metrics.sent("state", size)
		data = data[size:]
	}
}

// nearest reorders list so that its first k are the k closest (quickselect).
func nearest(list []candidate, k int) {
	lo, hi := 0, len(list)-1
	for lo < hi {
		pivot := list[lo+(hi-lo)/2].d2
		i, j := lo, hi
		for i <= j {
			for list[i].d2 < pivot {
				i++
			}
			for list[j].d2 > pivot {
				j--
			}
			if i <= j {
				list[i], list[j] = list[j], list[i]
				i++
				j--
			}
		}
		switch {
		case k-1 <= j:
			hi = j
		case k-1 >= i:
			lo = i
		default:
			return
		}
	}
}
