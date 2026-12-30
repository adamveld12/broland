package main

// The REST API under /admin on the public port, which changes what everyone
// shares. See docs/reference/bushwhacker-api.md.

import (
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"strings"
)

// maxTimestamp keeps sim time, some 300 years either way, exact to well under a millisecond.
const maxTimestamp = 1e10

//go:embed scenarios.json
var scenarioFile []byte

type scenario struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Airfield    string `json:"airfield"`
	Clock       struct {
		Time float64 `json:"time"`
		// 0, when left out, keeps the length of the day that there is.
		SecondsPerDay float64 `json:"secondsPerDay,omitempty"`
	} `json:"clock"`
	Weather scenarioWeather `json:"weather"`
}

type scenarioWeather struct {
	weatherSettings
	Time float64 `json:"time"`
}

func loadScenarios() ([]scenario, error) {
	var list []scenario
	if err := json.Unmarshal(scenarioFile, &list); err != nil {
		return nil, fmt.Errorf("scenarios.json: %w", err)
	}
	for _, s := range list {
		if err := s.Weather.check(); err != nil {
			return nil, fmt.Errorf("scenarios.json: %s: %w", s.ID, err)
		}
		if math.Abs(s.Clock.Time) > maxTimestamp {
			return nil, fmt.Errorf("scenarios.json: %s: clock time out of range", s.ID)
		}
		if s.Clock.SecondsPerDay != 0 {
			if err := checkSecondsPerDay(s.Clock.SecondsPerDay); err != nil {
				return nil, fmt.Errorf("scenarios.json: %s: %w", s.ID, err)
			}
		}
	}
	return list, nil
}

func within(name string, value, low, high float64) error {
	if !(value >= low && value <= high) {
		return fmt.Errorf("%s must be from %v to %v", name, low, high)
	}
	return nil
}

// check holds the settings to the ranges of the engine's sliders (src/studio/sky.ts).
func (s weatherSettings) check() error {
	return errors.Join(
		within("seed", float64(s.Seed), 0, 1_000_000),
		within("humidity", s.Humidity, -1, 1),
		within("temperature", s.Temperature, -10, 10),
		within("stability", s.Stability, -1, 1),
		within("wind", s.Wind, 0, 3),
		within("speed", s.Speed, 0.25, 2),
	)
}

func checkSecondsPerDay(seconds float64) error {
	return within("secondsPerDay", seconds, 10, 1e9)
}

// apiHandler serves /admin/. Without ADMIN_SECRET there is none.
func (s *server) apiHandler() http.Handler {
	if s.cfg.adminSecret == "" {
		return http.NotFoundHandler()
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /admin/clock", s.getClock)
	mux.HandleFunc("POST /admin/clock", s.postClock)
	mux.HandleFunc("DELETE /admin/clock", s.deleteClock)
	mux.HandleFunc("GET /admin/weather", s.getWeather)
	mux.HandleFunc("POST /admin/weather", s.postWeather)
	mux.HandleFunc("DELETE /admin/weather", s.deleteWeather)
	mux.HandleFunc("GET /admin/planes", s.getPlanes)
	mux.HandleFunc("POST /admin/planes", s.postPlanes)
	mux.HandleFunc("DELETE /admin/planes", s.deletePlanes)
	mux.HandleFunc("GET /admin/scenarios", s.getScenarios)
	mux.HandleFunc("POST /admin/scenarios/{id}", s.postScenario)

	secret := sha256.Sum256([]byte(s.cfg.adminSecret))
	return s.cors(func(w http.ResponseWriter, r *http.Request) {
		// A preflight carries no credentials.
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		given := r.Header.Get("Authorization")
		if token, ok := strings.CutPrefix(given, "Bearer "); ok && s.cfg.adminSecret != given {
			given = token
		}
		// Hashed, so that the comparison takes the same time whatever the length.
		sum := sha256.Sum256([]byte(given))
		if subtle.ConstantTimeCompare(sum[:], secret[:]) != 1 {
			writeError(w, http.StatusUnauthorized, "the Authorization header must be the admin secret")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		mux.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, reason string) {
	writeJSON(w, status, map[string]string{"error": reason})
}

// readJSON reads the one JSON object of a body into target, or answers 400.
func readJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(target)
	if err == nil {
		if _, extra := decoder.Token(); extra != io.EOF {
			err = errors.New("more than one value")
		}
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad body: "+err.Error())
		return false
	}
	return true
}

type clockResponse struct {
	Timestamp     float64 `json:"timestamp"`
	TimeOfDay     float64 `json:"timeOfDay"`
	SecondsPerDay float64 `json:"secondsPerDay"`
	DayOfYear     int     `json:"dayOfYear"`
	Season        string  `json:"season"`
}

func clockAt(c clockState, now int64) clockResponse {
	t := c.timeAt(now)
	d := dayOfYear(t)
	return clockResponse{Timestamp: t, TimeOfDay: localTime(t), SecondsPerDay: solarDay / c.Rate, DayOfYear: d, Season: seasonOf(d)}
}

func (s *server) getClock(w http.ResponseWriter, _ *http.Request) {
	state, now := s.world.sharedNow()
	writeJSON(w, http.StatusOK, clockAt(state.clock, now))
}

type clockRequest struct {
	Timestamp     *float64 `json:"timestamp"`
	TimeOfDay     *float64 `json:"timeOfDay"`
	SecondsPerDay *float64 `json:"secondsPerDay"`
	DayOfYear     *int     `json:"dayOfYear"`
	Season        *string  `json:"season"`
}

// target checks a request, and returns the day of the year it asks for, or -1.
func (c clockRequest) target() (int, error) {
	var errs []error
	if c.Timestamp != nil {
		errs = append(errs, within("timestamp", *c.Timestamp, -maxTimestamp, maxTimestamp))
	}
	if c.TimeOfDay != nil && !(*c.TimeOfDay >= 0 && *c.TimeOfDay < 24) {
		errs = append(errs, errors.New("timeOfDay must be at least 0 and less than 24"))
	}
	if c.SecondsPerDay != nil {
		errs = append(errs, checkSecondsPerDay(*c.SecondsPerDay))
	}
	target := -1
	if c.DayOfYear != nil {
		errs = append(errs, within("dayOfYear", float64(*c.DayOfYear), 0, yearDays-1))
		target = *c.DayOfYear
	}
	if c.Season != nil {
		i := slices.Index(seasons[:], *c.Season)
		switch {
		case i < 0:
			errs = append(errs, errors.New("season must be "+strings.Join(seasons[:], ", ")))
		case c.DayOfYear != nil:
			errs = append(errs, errors.New("give dayOfYear or season, not both"))
		default:
			target = seasonDay(i)
		}
	}
	return target, errors.Join(errs...)
}

func (s *server) postClock(w http.ResponseWriter, r *http.Request) {
	var request clockRequest
	if !readJSON(w, r, &request) {
		return
	}
	target, err := request.target()
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var reply clockResponse
	s.world.change(func(state *shared, now int64) {
		c := &state.clock
		t := c.timeAt(now)
		if request.Timestamp != nil {
			t = *request.Timestamp
		}
		if target >= 0 {
			t = setDayOfYear(t, target)
		}
		if request.TimeOfDay != nil {
			t = setLocalTime(t, *request.TimeOfDay)
		}
		if request.SecondsPerDay != nil {
			c.Rate = solarDay / *request.SecondsPerDay
		}
		c.Time, c.At = t, now
		reply = clockAt(*c, now)
	})
	slog.Info("clock set", "timestamp", reply.Timestamp, "secondsPerDay", reply.SecondsPerDay)
	writeJSON(w, http.StatusOK, reply)
}

func (s *server) deleteClock(w http.ResponseWriter, _ *http.Request) {
	var reply clockResponse
	s.world.change(func(state *shared, now int64) {
		state.clock = defaultClock(s.world.started)
		reply = clockAt(state.clock, now)
	})
	slog.Info("clock reset")
	writeJSON(w, http.StatusOK, reply)
}

func (s *server) getWeather(w http.ResponseWriter, _ *http.Request) {
	state, _ := s.world.sharedNow()
	writeJSON(w, http.StatusOK, state.weather.weatherSettings)
}

type weatherRequest struct {
	Seed        *int     `json:"seed"`
	Humidity    *float64 `json:"humidity"`
	Temperature *float64 `json:"temperature"`
	Stability   *float64 `json:"stability"`
	Wind        *float64 `json:"wind"`
	Speed       *float64 `json:"speed"`
	Paused      *bool    `json:"paused"`
}

func set[T any](target *T, value *T) {
	if value != nil {
		*target = *value
	}
}

func (r weatherRequest) apply(s *weatherSettings) {
	set(&s.Seed, r.Seed)
	set(&s.Humidity, r.Humidity)
	set(&s.Temperature, r.Temperature)
	set(&s.Stability, r.Stability)
	set(&s.Wind, r.Wind)
	set(&s.Speed, r.Speed)
	set(&s.Paused, r.Paused)
}

func (s *server) postWeather(w http.ResponseWriter, r *http.Request) {
	var request weatherRequest
	if !readJSON(w, r, &request) {
		return
	}
	// What is not given is good already, so the defaults stand in for it.
	given := defaultWeather
	request.apply(&given)
	if err := given.check(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var reply weatherSettings
	s.world.change(func(state *shared, now int64) {
		// The weather's clock carries on from where it is.
		state.weather.Time, state.weather.At = state.weather.timeAt(now), now
		request.apply(&state.weather.weatherSettings)
		reply = state.weather.weatherSettings
	})
	slog.Info("weather set", "weather", reply)
	writeJSON(w, http.StatusOK, reply)
}

func (s *server) deleteWeather(w http.ResponseWriter, _ *http.Request) {
	s.world.change(func(state *shared, _ int64) { state.weather = defaultWeatherState(s.world.started) })
	slog.Info("weather reset")
	writeJSON(w, http.StatusOK, defaultWeather)
}

type planesBody struct {
	Planes map[string]bool `json:"planes"`
}

func allowedPlanes(disabled [len(planes)]bool) planesBody {
	allowed := make(map[string]bool, len(planes))
	for i, name := range planes {
		allowed[name] = !disabled[i]
	}
	return planesBody{allowed}
}

func (s *server) getPlanes(w http.ResponseWriter, _ *http.Request) {
	state, _ := s.world.sharedNow()
	writeJSON(w, http.StatusOK, allowedPlanes(state.disabled))
}

func (s *server) postPlanes(w http.ResponseWriter, r *http.Request) {
	var request planesBody
	if !readJSON(w, r, &request) {
		return
	}
	if request.Planes == nil {
		writeError(w, http.StatusBadRequest, `the body must be {"planes":{"<id>":true or false}}`)
		return
	}
	for name := range request.Planes {
		if planeIndex(name) < 0 {
			writeError(w, http.StatusBadRequest, "plane must be one of "+strings.Join(planes[:], ", "))
			return
		}
	}
	var reply planesBody
	s.world.change(func(state *shared, _ int64) {
		for name, allowed := range request.Planes {
			state.disabled[planeIndex(name)] = !allowed
		}
		reply = allowedPlanes(state.disabled)
	})
	slog.Info("planes set", "planes", reply.Planes)
	writeJSON(w, http.StatusOK, reply)
}

func (s *server) deletePlanes(w http.ResponseWriter, _ *http.Request) {
	s.world.change(func(state *shared, _ int64) { state.disabled = [len(planes)]bool{} })
	slog.Info("planes reset")
	writeJSON(w, http.StatusOK, allowedPlanes([len(planes)]bool{}))
}

func (s *server) getScenarios(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.scenarios)
}

func (s *server) postScenario(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	i := slices.IndexFunc(s.scenarios, func(c scenario) bool { return c.ID == id })
	if i < 0 {
		writeError(w, http.StatusNotFound, "no such scenario")
		return
	}
	chosen := s.scenarios[i]
	var clock clockResponse
	s.world.change(func(state *shared, now int64) {
		state.clock.Time, state.clock.At = chosen.Clock.Time, now
		if chosen.Clock.SecondsPerDay != 0 {
			state.clock.Rate = solarDay / chosen.Clock.SecondsPerDay
		}
		state.weather = weatherState{weatherSettings: chosen.Weather.weatherSettings, Time: chosen.Weather.Time, At: now}
		clock = clockAt(state.clock, now)
	})
	slog.Info("scenario applied", "id", id)
	writeJSON(w, http.StatusOK, map[string]any{"clock": clock, "weather": chosen.Weather.weatherSettings})
}
