package main

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/otel/attribute"
	otelprometheus "go.opentelemetry.io/otel/exporters/prometheus"
	"go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
)

type metrics struct {
	handler http.Handler
	meter   metric.Meter

	joins, leaves, packets, bytes, dropped metric.Int64Counter
	sessionSeconds, tickSeconds            metric.Float64Histogram

	// Attribute sets are built once: these are counted on every datagram.
	traffic map[[2]string]metric.MeasurementOption
}

func newMetrics() (*metrics, error) {
	registry := prometheus.NewRegistry()
	registry.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	exporter, err := otelprometheus.New(otelprometheus.WithRegisterer(registry),
		otelprometheus.WithoutScopeInfo(), otelprometheus.WithoutTargetInfo())
	if err != nil {
		return nil, err
	}
	// No cardinality limit: there is a series for each player, and the default
	// of 2000 would fold the rest into one. MAX_PLAYERS bounds them.
	provider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(exporter), sdkmetric.WithCardinalityLimit(0))
	m := &metrics{
		handler: promhttp.HandlerFor(registry, promhttp.HandlerOpts{}),
		meter:   provider.Meter("bushwhacker"),
		traffic: make(map[[2]string]metric.MeasurementOption),
	}
	for _, direction := range []string{"in", "out"} {
		for _, channel := range []string{"control", "state"} {
			m.traffic[[2]string{direction, channel}] = metric.WithAttributeSet(attribute.NewSet(
				attribute.String("direction", direction), attribute.String("channel", channel)))
		}
	}

	counter := func(target *metric.Int64Counter, name, description, unit string) {
		if err == nil {
			*target, err = m.meter.Int64Counter(name, metric.WithDescription(description), metric.WithUnit(unit))
		}
	}
	histogram := func(target *metric.Float64Histogram, name, description string, bounds ...float64) {
		if err == nil {
			*target, err = m.meter.Float64Histogram(name, metric.WithDescription(description), metric.WithUnit("s"),
				metric.WithExplicitBucketBoundaries(bounds...))
		}
	}
	counter(&m.joins, "bushwhacker_joins", "Players who have joined.", "")
	counter(&m.leaves, "bushwhacker_leaves", "Players who have left, by reason.", "")
	counter(&m.packets, "bushwhacker_packets", "Data channel messages.", "")
	counter(&m.bytes, "bushwhacker_payload", "Data channel payload, without headers.", "By")
	counter(&m.dropped, "bushwhacker_dropped_packets", "Packets not accepted or not sent, by reason.", "")
	histogram(&m.sessionSeconds, "bushwhacker_session_duration", "How long players stayed.",
		10, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 14400)
	histogram(&m.tickSeconds, "bushwhacker_tick_duration", "Time to work out and send one tick.",
		0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5)
	return m, err
}

// observe registers the gauges read from the world at each scrape. A series
// that is not observed, as for a player who has left, is not exported.
func (m *metrics) observe(w *world) error {
	players, err := m.meter.Int64ObservableGauge("bushwhacker_players", metric.WithDescription("Players connected."))
	if err != nil {
		return err
	}
	byPlane, err := m.meter.Int64ObservableGauge("bushwhacker_players_by_plane", metric.WithDescription("Players connected, by plane."))
	if err != nil {
		return err
	}
	seconds, err := m.meter.Float64ObservableGauge("bushwhacker_player_session", metric.WithUnit("s"),
		metric.WithDescription("How long each connected player has been on."))
	if err != nil {
		return err
	}
	_, err = m.meter.RegisterCallback(func(_ context.Context, o metric.Observer) error {
		list := w.list()
		o.ObserveInt64(players, int64(len(list)))
		var counts [len(planes)]int64
		for _, p := range list {
			// A player who has not chosen yet has none.
			if i := planeIndex(p.Plane); i >= 0 {
				counts[i]++
			}
			o.ObserveFloat64(seconds, p.ConnectedSeconds, metric.WithAttributes(
				attribute.String("id", strconv.Itoa(int(p.ID))),
				attribute.String("name", p.Name),
				attribute.String("plane", p.Plane)))
		}
		for i, name := range planes {
			o.ObserveInt64(byPlane, counts[i], metric.WithAttributes(attribute.String("plane", name)))
		}
		return nil
	}, players, byPlane, seconds)
	return err
}

func (m *metrics) joined() { m.joins.Add(context.Background(), 1) }

func (m *metrics) left(reason string, seconds float64) {
	m.leaves.Add(context.Background(), 1, metric.WithAttributes(attribute.String("reason", reason)))
	m.sessionSeconds.Record(context.Background(), seconds)
}

func (m *metrics) received(channel string, size int) { m.count("in", channel, size) }
func (m *metrics) sent(channel string, size int)     { m.count("out", channel, size) }

func (m *metrics) count(direction, channel string, size int) {
	set := m.traffic[[2]string{direction, channel}]
	m.packets.Add(context.Background(), 1, set)
	m.bytes.Add(context.Background(), int64(size), set)
}

func (m *metrics) drop(reason string) {
	m.dropped.Add(context.Background(), 1, metric.WithAttributes(attribute.String("reason", reason)))
}

func (m *metrics) ticked(d time.Duration) { m.tickSeconds.Record(context.Background(), d.Seconds()) }
