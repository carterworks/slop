// Command clipsmash serves dialogue search over a local media collection.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/ingest"
	"clipsmash/internal/jobs"
	"clipsmash/internal/playback"
	"clipsmash/internal/scan"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
	"clipsmash/internal/web"
)

var version = "dev"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "clipsmash:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fs := flag.NewFlagSet("clipsmash", flag.ContinueOnError)
	configPath := fs.String("config", "", "path to JSON config file")
	dataDir := fs.String("data", "", "override data directory")
	addr := fs.String("addr", "", "override listen address")
	fs.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: clipsmash [-config file] [-data dir] [-addr host:port] <serve|scan|search|version> [args]")
		fs.PrintDefaults()
	}
	// Global flags are accepted before or after the command name.
	command := "serve"
	if err := fs.Parse(args); err != nil {
		return err
	}
	rest := fs.Args()
	if len(rest) > 0 && len(rest[0]) > 0 && rest[0][0] != '-' {
		command = rest[0]
		if err := fs.Parse(rest[1:]); err != nil {
			return err
		}
		rest = fs.Args()
	}

	cfg, err := config.Load(*configPath)
	if err != nil {
		return err
	}
	if *dataDir != "" {
		cfg.DataDir = *dataDir
		cfg.DBPath = ""
	}
	if *addr != "" {
		cfg.Addr = *addr
	}
	if cfg.DBPath == "" {
		cfg.DBPath = filepath.Join(cfg.DataDir, "clipsmash.db")
	}

	switch command {
	case "serve":
		return serve(cfg)
	case "scan":
		return runScan(cfg, rest)
	case "search":
		return runSearch(cfg, rest)
	case "version":
		fmt.Println("clipsmash", version)
		return nil
	default:
		return fmt.Errorf("unknown command %q", command)
	}
}

func newLogger(cfg config.Config) *slog.Logger {
	level := slog.LevelInfo
	switch cfg.LogLevel {
	case "debug":
		level = slog.LevelDebug
	case "warn":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	}
	return slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))
}

func serve(cfg config.Config) error {
	log := newLogger(cfg)
	// Extraction temp space is process-scoped; clear leftovers from a crash.
	_ = os.RemoveAll(filepath.Join(cfg.DataDir, "tmp"))
	st, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer st.Close()

	searchSvc := search.New(st, search.Config{
		NearSpanTokens: cfg.NearSpanTokens,
		MaxGapMS:       cfg.MaxGapMS,
		MaxCandidates:  cfg.SearchMaxCandidates,
		MaxQueryTokens: cfg.MaxQueryTokens,
	})
	scanner := scan.New(st, cfg, log)
	ingester := ingest.New(st, cfg, log)
	playbackSvc := playback.NewService(st, cfg, log)
	runner := jobs.New(st, cfg, log, scanner, ingester, playbackSvc)
	ingester.OCR = runner.OCR()

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	if err := runner.Start(ctx); err != nil {
		return err
	}
	defer runner.Stop()

	srv, err := web.New(st, cfg, searchSvc, playbackSvc, runner, log)
	if err != nil {
		return err
	}
	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	errc := make(chan error, 1)
	go func() {
		log.Info("clipsmash listening", "addr", cfg.Addr, "data", cfg.DataDir, "roots", len(cfg.Roots))
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errc <- err
		}
	}()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	log.Info("shutting down")
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer shutdownCancel()
	_ = httpServer.Shutdown(shutdownCtx)
	return nil
}

func runScan(cfg config.Config, args []string) error {
	log := newLogger(cfg)
	st, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer st.Close()
	scanner := scan.New(st, cfg, log)
	trigger := "manual"
	if len(args) > 0 {
		trigger = args[0]
	}
	stats, err := scanner.Run(context.Background(), trigger)
	if err != nil {
		return err
	}
	fmt.Printf("scan complete: seen=%d added=%d changed=%d missing=%d sidecars=%d enqueued=%d\n",
		stats.FilesSeen, stats.FilesAdded, stats.FilesChanged, stats.FilesMissing, stats.SidecarsSeen, stats.Enqueued)
	if stats.Errors != "" {
		fmt.Fprintln(os.Stderr, stats.Errors)
	}
	fmt.Println("note: ingestion runs in the serve process; run 'clipsmash serve' to process the queue")
	return nil
}

func runSearch(cfg config.Config, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: clipsmash search <query>")
	}
	st, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer st.Close()
	svc := search.New(st, search.Config{
		NearSpanTokens: cfg.NearSpanTokens,
		MaxGapMS:       cfg.MaxGapMS,
		MaxCandidates:  cfg.SearchMaxCandidates,
		MaxQueryTokens: cfg.MaxQueryTokens,
	})
	query := args[0]
	limit := 10
	if len(args) > 1 {
		if n, err := strconv.Atoi(args[1]); err == nil {
			limit = n
		}
	}
	results, err := svc.Search(context.Background(), query, limit, 0)
	if err != nil {
		return err
	}
	for _, res := range results {
		title := res.File.Title
		if res.File.Kind == "tv" {
			title = fmt.Sprintf("%s S%02dE%02d", res.File.ShowTitle, res.File.Season, res.File.Episode)
		} else if res.File.Year > 0 {
			title = fmt.Sprintf("%s (%d)", title, res.File.Year)
		}
		fmt.Printf("%s @ %s [%s]\n  %s\n", title, formatMS(res.StartMS), res.Source.Identity, join(res.Matched))
	}
	if len(results) == 0 {
		fmt.Println("no matches")
	}
	return nil
}

func formatMS(ms int64) string {
	s := ms / 1000
	return fmt.Sprintf("%02d:%02d:%02d", s/3600, (s%3600)/60, s%60)
}

func join(cues []store.Cue) string {
	out := ""
	for i, c := range cues {
		if i > 0 {
			out += " / "
		}
		out += c.Text
	}
	return out
}
