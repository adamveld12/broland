package main

// What everyone who has joined shares: the clock, the weather and which planes
// may be chosen. The relay is the authority; nothing outlives it.

import (
	"encoding/json"
	"log/slog"
	"time"
)

// defaultTime is 10:00 at Alder Field on the first day, as the game's world starts.
const defaultTime = -10_582.0

// A day lasts half an hour of real time unless set otherwise.
const defaultSecondsPerDay = 1800.0

// The weather of the game's world (games/bushwhacker/client/airfields.ts).
var defaultWeather = weatherSettings{Humidity: -0.2, Stability: 0.3, Wind: 0.35, Speed: 1}

// clockState: sim time was Time at At, and runs at Rate.
type clockState struct {
	Time float64 `json:"time"`
	At   int64   `json:"at"` // Unix milliseconds
	Rate float64 `json:"rate"`
}

func (c clockState) timeAt(now int64) float64 { return c.Time + float64(now-c.At)/1000*c.Rate }

type weatherSettings struct {
	Seed        int     `json:"seed"`
	Humidity    float64 `json:"humidity"`
	Temperature float64 `json:"temperature"`
	Stability   float64 `json:"stability"`
	Wind        float64 `json:"wind"`
	Speed       float64 `json:"speed"`
	Paused      bool    `json:"paused"`
}

// weatherState: the weather's own time was Time at At, and runs at Speed unless paused.
type weatherState struct {
	weatherSettings
	Time float64 `json:"time"`
	At   int64   `json:"at"` // Unix milliseconds
}

func (w weatherState) timeAt(now int64) float64 {
	if w.Paused {
		return w.Time
	}
	return w.Time + float64(now-w.At)/1000*w.Speed
}

type shared struct {
	clock    clockState
	weather  weatherState
	disabled [len(planes)]bool
}

func defaultClock(started time.Time) clockState {
	return clockState{Time: defaultTime, At: started.UnixMilli(), Rate: solarDay / defaultSecondsPerDay}
}

func defaultWeatherState(started time.Time) weatherState {
	return weatherState{weatherSettings: defaultWeather, At: started.UnixMilli()}
}

type worldMessage struct {
	Type     string       `json:"type"`
	Now      int64        `json:"now"`
	Clock    clockState   `json:"clock"`
	Weather  weatherState `json:"weather"`
	Disabled []string     `json:"disabled"`
}

// message is the "world" control message. Called with world.mu held.
func (w *world) message() worldMessage {
	disabled := []string{}
	for i, off := range w.shared.disabled {
		if off {
			disabled = append(disabled, planes[i])
		}
	}
	return worldMessage{Type: "world", Now: time.Now().UnixMilli(), Clock: w.shared.clock, Weather: w.shared.weather, Disabled: disabled}
}

// change edits what is shared and tells everyone. The lock is held while
// sending, so that no player gets an older state after a newer one.
func (w *world) change(edit func(s *shared, now int64)) {
	w.mu.Lock()
	defer w.mu.Unlock()
	edit(&w.shared, time.Now().UnixMilli())
	data, err := json.Marshal(w.message())
	if err != nil {
		slog.Error("encode control message", "error", err.Error())
		return
	}
	for _, pl := range w.players {
		pl.peer.sendData(data)
	}
}

// sharedNow is a copy of what is shared, and the time it was taken.
func (w *world) sharedNow() (shared, int64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.shared, time.Now().UnixMilli()
}
