package web

import (
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// handleMedia serves an original media file for direct playback. Only files
// whose plan is direct for the requested profile are served; everything else
// must go through the playback artifact endpoint.
func (s *Server) handleMedia(w http.ResponseWriter, r *http.Request) {
	fileID := queryPathInt64(r, "id")
	profile := r.URL.Query().Get("profile")
	if profile == "" {
		profile = "chromium"
	}
	path, plan, err := s.playback.DirectPath(r.Context(), fileID, profile)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error": err.Error(), "mode": plan.Mode, "reason": plan.Reason,
		})
		return
	}
	s.serveFile(w, r, path, mediaContentType(path))
}

// mediaContentType picks the delivery MIME type from the served file: WebM
// direct delivery must not be advertised as video/mp4.
func mediaContentType(path string) string {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".webm":
		return "video/webm"
	default:
		return "video/mp4"
	}
}

// handleArtifact serves a prepared remux artifact.
func (s *Server) handleArtifact(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	artifact, err := s.st.GetArtifactByID(r.Context(), id)
	if err != nil {
		http.Error(w, "artifact not found", http.StatusNotFound)
		return
	}
	if artifact.State != "ready" {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error": "artifact not ready", "state": artifact.State, "progress": artifact.Progress,
		})
		return
	}
	// Enforce the same currentness predicate as status and preparation: a
	// ready row built from a superseded media fingerprint or output
	// configuration must not be served under a stale URL.
	plan, file, err := s.playback.Plan(r.Context(), artifact.FileID, artifact.Profile)
	if err != nil || !s.playback.ArtifactUsable(file, plan, artifact) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "artifact is not current", "state": "stale"})
		return
	}
	_ = s.st.TouchArtifact(r.Context(), artifact.ID)
	s.serveFile(w, r, artifact.Path, "video/mp4")
}

func (s *Server) serveFile(w http.ResponseWriter, r *http.Request, path, contentType string) {
	f, err := os.Open(path)
	if err != nil {
		http.Error(w, "media unavailable", http.StatusNotFound)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		http.Error(w, "media unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Accept-Ranges", "bytes")
	http.ServeContent(w, r, filepath.Base(path), info.ModTime(), f)
}
