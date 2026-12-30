package main

// Terra's sun as the engine has it, for the longitude of Alder Field: a port of
// the clock of src/nav/index.ts over src/bodies. Times are the engine's
// sim.time, seconds.

import "math"

const (
	// A turn against the stars (TERRA.day in src/bodies/home.ts).
	day = 86_400.0
	// Once round the sun (YEAR in src/bodies/home.ts).
	year = 365.25 * day
	// TERRA.tilt, radians. The orbit is a circle that starts at the northern spring equinox.
	tilt = 0.409
	// Whole days of the year; the part of a day over counts as the last.
	yearDays = 365
	// One midnight to the next, on average: the orbit adds to a turn.
	solarDay = day / (1 - day/year)
	// Alder Field, degrees east (games/bushwhacker/client/airfields.json).
	longitude = -165.95469
)

func wrap(x, span float64) float64 { return math.Mod(math.Mod(x, span)+span, span) }

// localTime is the local solar time at Alder Field, hours.
func localTime(t float64) float64 {
	orbit := math.Mod(t, year) * (2 * math.Pi / year)
	turn := math.Mod(t, day) * (2 * math.Pi / day)
	// The sun's longitude in the surface axes.
	sun := math.Atan2(-math.Cos(tilt)*math.Sin(orbit), -math.Cos(orbit)) - turn
	return wrap(12+(longitude*math.Pi/180-sun)*12/math.Pi, 24)
}

// dayOfYear counts from 0, the northern spring equinox, and holds all local day.
func dayOfYear(t float64) int {
	noon := t + (12-localTime(t))*(day/24)
	return min(yearDays-1, int(wrap(noon+day/2, year)/day))
}

// settle takes up what the orbit adds to a change of the clock.
func settle(t, hours float64) float64 {
	for range 3 {
		t += (wrap(hours-localTime(t)+12, 24) - 12) * (day / 24)
	}
	return t
}

// setLocalTime moves the clock within the current local day.
func setLocalTime(t, hours float64) float64 {
	return settle(t+(hours-localTime(t))*(day/24), hours)
}

// setDayOfYear moves the clock to another day of the year, keeping the local time.
func setDayOfYear(t float64, target int) float64 {
	hours := localTime(t)
	t = settle(t+float64(target-dayOfYear(t))*day, hours)
	// The orbit has moved the sun by hours, which can end on the day beside.
	off := target - dayOfYear(t)
	if off == 0 {
		return t
	}
	if off > 1 || off < -1 {
		off = -off
	}
	return settle(t+math.Copysign(day, float64(off)), hours)
}

// The seasons of the north, a quarter of the year each, from day 0.
var seasons = [...]string{"spring", "summer", "autumn", "winter"}

func seasonOf(dayOfYear int) string { return seasons[dayOfYear*len(seasons)/yearDays] }

// seasonDay is the day in the middle of a season.
func seasonDay(index int) int { return (2*index + 1) * yearDays / (2 * len(seasons)) }
