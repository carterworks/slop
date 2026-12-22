// Package web serves the clipsmash UI and JSON API.
package web

import (
	"embed"
	"fmt"
	"html/template"
	"log/slog"
	"net/http"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/jobs"
	"clipsmash/internal/playback"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
)

//go:embed templates/*.html static/*
var assets embed.FS

// Server is the HTTP application.
type Server struct {
	st       *store.Store
	cfg      config.Config
	search   *search.Service
	playback *playback.Service
	runner   *jobs.Runner
	log      *slog.Logger
	tmpl     map[string]*template.Template
}

// pageTemplates are the renderable pages; each gets its own set so the shared
// "content" block resolves to the right page.
var pageTemplates = []string{"search.html", "watch.html", "library.html", "file.html", "jobs.html"}

// New creates a web server.
func New(st *store.Store, cfg config.Config, searchSvc *search.Service, playbackSvc *playback.Service, runner *jobs.Runner, log *slog.Logger) (*Server, error) {
	if log == nil {
		log = slog.Default()
	}
	funcs := template.FuncMap{
		"timestamp": formatTimestamp,
		"duration":  formatDuration,
		"langlabel": languageLabel,
		"pct":       func(f float64) string { return fmt.Sprintf("%.0f%%", f*100) },
		"yesno": func(b bool) string {
			if b {
				return "yes"
			}
			return "no"
		},
	}
	tmpl := map[string]*template.Template{}
	for _, page := range pageTemplates {
		t, err := template.New(page).Funcs(funcs).ParseFS(assets, "templates/layout.html", "templates/"+page)
		if err != nil {
			return nil, fmt.Errorf("parse templates (%s): %w", page, err)
		}
		tmpl[page] = t
	}
	return &Server{st: st, cfg: cfg, search: searchSvc, playback: playbackSvc, runner: runner, log: log, tmpl: tmpl}, nil
}

// Handler returns the HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.handleSearchPage)
	mux.HandleFunc("GET /search", s.handleSearchPage)
	mux.HandleFunc("GET /watch", s.handleWatchPage)
	mux.HandleFunc("GET /library", s.handleLibraryPage)
	mux.HandleFunc("GET /file/{id}", s.handleFilePage)
	mux.HandleFunc("GET /jobs", s.handleJobsPage)
	mux.HandleFunc("GET /static/{path...}", s.handleStatic)

	mux.HandleFunc("GET /api/search", s.apiSearch)
	mux.HandleFunc("GET /api/coverage", s.apiCoverage)
	mux.HandleFunc("GET /api/jobs", s.apiJobs)
	mux.HandleFunc("POST /api/scan", s.apiScan)
	mux.HandleFunc("POST /api/reprocess", s.apiReprocess)
	mux.HandleFunc("POST /api/selection", s.apiSelection)
	mux.HandleFunc("GET /api/playback/status", s.apiPlaybackStatus)
	mux.HandleFunc("POST /api/playback/prepare", s.apiPlaybackPrepare)

	mux.HandleFunc("GET /media/{id}", s.handleMedia)
	mux.HandleFunc("GET /playback/{id}", s.handleArtifact)
	return logRequests(s.log, mux)
}

func (s *Server) render(w http.ResponseWriter, name string, data any) {
	t, ok := s.tmpl[name]
	if !ok {
		http.Error(w, "unknown template "+name, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := t.ExecuteTemplate(w, "layout", data); err != nil {
		s.log.Error("template render failed", "template", name, "error", err)
	}
}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	path := "static/" + r.PathValue("path")
	if path == "static/" {
		http.NotFound(w, r)
		return
	}
	data, err := assets.ReadFile(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	switch {
	case len(path) > 4 && path[len(path)-4:] == ".css":
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
	case len(path) > 3 && path[len(path)-3:] == ".js":
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	default:
		w.Header().Set("Content-Type", "application/octet-stream")
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	_, _ = w.Write(data)
}

func logRequests(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: 200}
		next.ServeHTTP(rec, r)
		if rec.status >= 500 {
			log.Error("http", "method", r.Method, "path", r.URL.Path, "status", rec.status, "dur", time.Since(start).String())
		}
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}
