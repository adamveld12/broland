package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/pion/ice/v4"
	"github.com/pion/webrtc/v4"
	"golang.org/x/time/rate"
)

const (
	joinTimeout   = 10 * time.Second
	silentTimeout = 30 * time.Second // background tabs throttle their timers
	gatherTimeout = 5 * time.Second
	closeGrace    = 500 * time.Millisecond // for an error message to get out

	maxPending  = 512 // peer connections that have not joined
	maxBody     = 64 << 10
	maxInbound  = 4 << 10
	maxNameLen  = 24
	stateRate   = 20 // packets a second: twice what a client sends, for bunching
	stateBurst  = 30
	udpBuffer   = 4 << 20
	sctpReceive = 64 << 10
)

type server struct {
	cfg     config
	world   *world
	metrics *metrics
	api     *webrtc.API

	pending atomic.Int32
	closing atomic.Bool

	mu    sync.Mutex
	peers map[*peer]struct{}

	// Serves the game, or nil.
	web http.HandlerFunc

	scenarios []scenario
}

func newServer(cfg config, w *world, m *metrics) (*server, error) {
	var web http.HandlerFunc
	if cfg.webDir != "" {
		var err error
		if web, err = loadWeb(cfg.webDir); err != nil {
			return nil, err
		}
	}
	scenarios, err := loadScenarios()
	if err != nil {
		return nil, err
	}
	// Loopback lets a browser on the same machine connect with no network. Not with a public address: the rewrite
	// gives the loopback and the real candidate the same address, and then no check is answered.
	loopback := cfg.publicIP == ""
	options := []ice.UDPMuxFromPortOption{
		ice.UDPMuxFromPortWithNetworks(ice.NetworkTypeUDP4),
		ice.UDPMuxFromPortWithReadBufferSize(udpBuffer),
		ice.UDPMuxFromPortWithWriteBufferSize(udpBuffer),
	}
	if loopback {
		options = append(options, ice.UDPMuxFromPortWithLoopback())
	}
	mux, err := ice.NewMultiUDPMuxFromPort(cfg.udpPort, options...)
	if err != nil {
		return nil, err
	}
	var settings webrtc.SettingEngine
	settings.SetICEUDPMux(mux)
	settings.SetIncludeLoopbackCandidate(loopback)
	settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	// The relay is reachable at a known address, so it only answers checks.
	settings.SetLite(true)
	settings.SetICEMulticastDNSMode(ice.MulticastDNSModeDisabled)
	settings.SetSCTPMaxMessageSize(maxInbound)
	settings.SetSCTPMaxReceiveBufferSize(sctpReceive)
	if cfg.publicIP != "" {
		err := settings.SetICEAddressRewriteRules(webrtc.ICEAddressRewriteRule{
			External:        []string{cfg.publicIP},
			AsCandidateType: webrtc.ICECandidateTypeHost,
			Mode:            webrtc.ICEAddressRewriteReplace,
		})
		if err != nil {
			return nil, err
		}
	}
	return &server{
		cfg:       cfg,
		world:     w,
		metrics:   m,
		api:       webrtc.NewAPI(webrtc.WithSettingEngine(settings)),
		peers:     make(map[*peer]struct{}),
		web:       web,
		scenarios: scenarios,
	}, nil
}

// peer is one browser's connection, before and after it joins.
type peer struct {
	server  *server
	pc      *webrtc.PeerConnection
	control atomic.Pointer[webrtc.DataChannel]
	state   atomic.Pointer[webrtc.DataChannel]

	lastSeen atomic.Int64 // Unix nanoseconds of the last message
	pending  atomic.Bool  // counted in server.pending
	rejected atomic.Bool  // told why, and about to be closed

	limit *rate.Limiter // used only by the state channel's read loop

	mu        sync.Mutex
	player    *player
	closed    bool
	joinTimer *time.Timer
}

func (s *server) publicHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /lobby", s.cors(s.lobby))
	mux.HandleFunc("POST /offer", s.cors(s.offer))
	mux.HandleFunc("OPTIONS /offer", s.cors(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	if s.web != nil {
		mux.HandleFunc("GET /", s.web)
	}
	api := s.apiHandler()
	// Apart from the rest: the game's "GET /" would answer other methods on these paths with 405.
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/admin/") {
			api.ServeHTTP(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *server) cors(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", s.cfg.allowedOrigin)
		h.Set("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS")
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		h.Set("Access-Control-Max-Age", "86400")
		next(w, r)
	}
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	if s.closing.Load() {
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
		return
	}
	w.Write([]byte("ok\n"))
}

func (s *server) offer(w http.ResponseWriter, r *http.Request) {
	var offer webrtc.SessionDescription
	body := http.MaxBytesReader(w, r.Body, maxBody)
	if err := json.NewDecoder(body).Decode(&offer); err != nil || offer.Type != webrtc.SDPTypeOffer {
		http.Error(w, "the body must be an SDP offer", http.StatusBadRequest)
		return
	}
	if s.closing.Load() {
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
		return
	}
	if s.pending.Add(1) > maxPending {
		s.pending.Add(-1)
		http.Error(w, "too many connections are waiting to join", http.StatusServiceUnavailable)
		return
	}
	p, err := s.newPeer()
	if err != nil {
		s.pending.Add(-1)
		slog.Error("new peer connection", "error", err.Error())
		http.Error(w, "cannot connect", http.StatusInternalServerError)
		return
	}
	answer, err := p.answer(r.Context(), offer)
	if err != nil {
		p.close("bad_offer")
		http.Error(w, "cannot answer this offer", http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(answer)
}

func (s *server) newPeer() (*peer, error) {
	pc, err := s.api.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return nil, err
	}
	p := &peer{server: s, pc: pc, limit: rate.NewLimiter(stateRate, stateBurst)}
	p.pending.Store(true)
	p.lastSeen.Store(time.Now().UnixNano())

	s.mu.Lock()
	s.peers[p] = struct{}{}
	s.mu.Unlock()

	p.mu.Lock()
	p.joinTimer = time.AfterFunc(joinTimeout, func() { p.close("no_join") })
	p.mu.Unlock()

	pc.OnDataChannel(p.accept)
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		switch state {
		case webrtc.PeerConnectionStateFailed:
			p.close("ice_failed")
		case webrtc.PeerConnectionStateClosed:
			p.close("left")
		}
	})
	return p, nil
}

func (p *peer) answer(ctx context.Context, offer webrtc.SessionDescription) (*webrtc.SessionDescription, error) {
	if err := p.pc.SetRemoteDescription(offer); err != nil {
		return nil, err
	}
	answer, err := p.pc.CreateAnswer(nil)
	if err != nil {
		return nil, err
	}
	gathered := webrtc.GatheringCompletePromise(p.pc)
	if err := p.pc.SetLocalDescription(answer); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, gatherTimeout)
	defer cancel()
	select {
	case <-gathered:
		return p.pc.LocalDescription(), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (p *peer) accept(dc *webrtc.DataChannel) {
	var slot *atomic.Pointer[webrtc.DataChannel]
	var handle func(webrtc.DataChannelMessage)
	switch dc.Label() {
	case "control":
		slot, handle = &p.control, p.onControl
	case "state":
		slot, handle = &p.state, p.onState
	}
	if slot == nil || !slot.CompareAndSwap(nil, dc) {
		p.close("protocol")
		return
	}
	dc.OnMessage(handle)
	dc.OnClose(func() { p.close("left") })
}

// clientMessage is what a browser sends on the control channel: "join" with a
// name, once and first, then "plane" with a plane, as often as it likes.
type clientMessage struct {
	Type  string `json:"type"`
	Name  string `json:"name"`
	Plane string `json:"plane"`
}

func (p *peer) onControl(msg webrtc.DataChannelMessage) {
	p.lastSeen.Store(time.Now().UnixNano())
	p.server.metrics.received("control", len(msg.Data))
	if p.rejected.Load() {
		return
	}
	var message clientMessage
	err := json.Unmarshal(msg.Data, &message)
	switch {
	case err == nil && message.Type == "join":
		p.join(message.Name)
	case err == nil && message.Type == "plane":
		p.choose(message.Plane)
	default:
		p.reject("expected a join or plane message", "protocol")
	}
}

func (p *peer) join(name string) {
	name = strings.TrimSpace(name)
	if n := utf8.RuneCountInString(name); n < 1 || n > maxNameLen || strings.ContainsFunc(name, unicode.IsControl) {
		p.reject("name must be 1 to 24 characters, without control characters", "protocol")
		return
	}
	if offensive(name) {
		p.reject("choose another name", "protocol")
		return
	}

	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	if p.player != nil {
		p.mu.Unlock()
		p.reject("already joined", "protocol")
		return
	}
	p.player = p.server.world.join(p, name)
	joined := p.player != nil
	if joined {
		p.joinTimer.Stop()
	}
	p.mu.Unlock()

	if !joined {
		p.reject("the server is full", "full")
		return
	}
	p.release()
}

func (p *peer) choose(plane string) {
	if planeIndex(plane) < 0 {
		p.reject("plane must be one of "+strings.Join(planes[:], ", "), "protocol")
		return
	}
	p.mu.Lock()
	pl := p.player
	p.mu.Unlock()
	if pl == nil {
		p.reject("join first", "protocol")
		return
	}
	p.server.world.choose(pl, plane)
}

func (p *peer) onState(msg webrtc.DataChannelMessage) {
	now := time.Now()
	p.lastSeen.Store(now.UnixNano())
	p.server.metrics.received("state", len(msg.Data))

	p.mu.Lock()
	pl := p.player
	p.mu.Unlock()
	switch {
	case pl == nil:
		p.server.metrics.drop("not_joined")
	case msg.IsString || len(msg.Data) != stateSize:
		p.server.metrics.drop("length")
	case !p.limit.AllowN(now, 1):
		p.server.metrics.drop("rate")
	default:
		if reason := p.server.world.update(pl, msg.Data); reason != "" {
			p.server.metrics.drop(reason)
		}
	}
}

// send writes a control message. A peer that lets them pile up is closed,
// since dropping one would leave its view of the world wrong.
func (p *peer) send(message any) {
	data, err := json.Marshal(message)
	if err != nil {
		slog.Error("encode control message", "error", err.Error())
		return
	}
	p.sendData(data)
}

// sendData is send for a message already encoded.
func (p *peer) sendData(data []byte) {
	dc := p.control.Load()
	if dc == nil || dc.ReadyState() != webrtc.DataChannelStateOpen {
		return
	}
	if dc.BufferedAmount() > maxControlBuffered {
		p.server.metrics.drop("control_backpressure")
		go p.close("slow")
		return
	}
	if dc.SendText(string(data)) == nil {
		p.server.metrics.sent("control", len(data))
	}
}

func (p *peer) reject(reason, leaveReason string) {
	if !p.rejected.CompareAndSwap(false, true) {
		return
	}
	p.send(map[string]string{"type": "error", "reason": reason})
	time.AfterFunc(closeGrace, func() { p.close(leaveReason) })
}

// release gives back the peer's place among those waiting to join.
func (p *peer) release() {
	if p.pending.CompareAndSwap(true, false) {
		p.server.pending.Add(-1)
	}
}

// close ends the connection once; the first reason given is the one recorded.
// It may be called while the world's lock is not held.
func (p *peer) close(reason string) {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	pl := p.player
	p.joinTimer.Stop()
	p.mu.Unlock()

	if pl != nil {
		p.server.world.leave(pl, reason)
	}
	p.release()
	p.server.mu.Lock()
	delete(p.server.peers, p)
	p.server.mu.Unlock()
	// Closing waits on Pion's own goroutines, which may be the caller.
	go p.pc.Close()
}

func (s *server) allPeers() []*peer {
	s.mu.Lock()
	defer s.mu.Unlock()
	peers := make([]*peer, 0, len(s.peers))
	for p := range s.peers {
		peers = append(peers, p)
	}
	return peers
}

// sweep closes peers that have gone silent. Those not yet joined have their
// own, shorter, timer.
func (s *server) sweep(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			oldest := now.Add(-silentTimeout).UnixNano()
			for _, p := range s.allPeers() {
				if p.lastSeen.Load() < oldest {
					p.close("timeout")
				}
			}
		}
	}
}

func (s *server) shutdown() {
	s.closing.Store(true)
	peers := s.allPeers()
	for _, p := range peers {
		p.reject("the server is shutting down", "shutdown")
	}
	if len(peers) == 0 {
		return
	}
	time.Sleep(closeGrace)
	for _, p := range peers {
		p.close("shutdown")
		p.pc.Close()
	}
}
