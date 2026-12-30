// Command relay is the Bushwhacker multiplayer relay: browsers connect to it
// over WebRTC data channels and it passes each player's state to the players
// near them. See docs/design/bushwhacker.md for the protocol.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"
)

type config struct {
	publicAddr    string
	adminAddr     string
	udpPort       int
	publicIP      string
	allowedOrigin string
	maxPlayers    int
	// Guards /admin/ on the public port. Empty to have none.
	adminSecret string
	// The game's build, served at /. Empty to serve none.
	webDir string
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback, max int) (int, error) {
	n, err := strconv.Atoi(env(key, strconv.Itoa(fallback)))
	if err != nil || n < 1 || n > max {
		return 0, fmt.Errorf("%s must be a whole number from 1 to %d", key, max)
	}
	return n, nil
}

func loadConfig() (config, error) {
	cfg := config{
		publicAddr:    env("PUBLIC_ADDR", ":8080"),
		adminAddr:     env("ADMIN_ADDR", ":9090"),
		publicIP:      env("PUBLIC_IP", ""),
		allowedOrigin: env("ALLOWED_ORIGIN", "*"),
		webDir:        env("WEB_DIR", ""),
		adminSecret:   env("ADMIN_SECRET", ""),
	}
	if cfg.publicIP != "" && net.ParseIP(cfg.publicIP).To4() == nil {
		return cfg, fmt.Errorf("PUBLIC_IP must be an IPv4 address, not %q", cfg.publicIP)
	}
	var err error
	if cfg.udpPort, err = envInt("UDP_PORT", 50000, 65535); err != nil {
		return cfg, err
	}
	// Player ids are 16 bits and 0 is not used.
	cfg.maxPlayers, err = envInt("MAX_PLAYERS", 3000, 65535)
	return cfg, err
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("relay stopped", "error", err.Error())
		os.Exit(1)
	}
}

func run() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	m, err := newMetrics()
	if err != nil {
		return err
	}
	w := newWorld(cfg.maxPlayers, m)
	if err := m.observe(w); err != nil {
		return err
	}
	srv, err := newServer(cfg, w, m)
	if err != nil {
		return err
	}

	public := httpServer(cfg.publicAddr, srv.publicHandler())
	admin := httpServer(cfg.adminAddr, srv.adminHandler())
	failed := make(chan error, 2)
	for _, s := range []*http.Server{public, admin} {
		listener, err := net.Listen("tcp", s.Addr)
		if err != nil {
			return err
		}
		go func() {
			if err := s.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
				failed <- err
			}
		}()
	}
	go w.run(ctx)
	go srv.sweep(ctx)
	slog.Info("relay started", "publicAddr", cfg.publicAddr, "adminAddr", cfg.adminAddr,
		"udpPort", cfg.udpPort, "publicIP", cfg.publicIP, "maxPlayers", cfg.maxPlayers, "webDir", cfg.webDir,
		"adminAPI", cfg.adminSecret != "")

	select {
	case <-ctx.Done():
	case err = <-failed:
	}
	slog.Info("relay shutting down")
	srv.shutdown()
	timeout, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return errors.Join(err, public.Shutdown(timeout), admin.Shutdown(timeout))
}

func httpServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
}
