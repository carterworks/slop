package web

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"

	"clipsmash/internal/store"
)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) apiSearch(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing q"})
		return
	}
	limit := queryInt(r, "limit", s.cfg.SearchPageSize)
	offset := queryInt(r, "offset", 0)
	results, err := s.search.Search(ctx, q, limit, offset)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	profile, explicitProfile := resolveProfile(r)
	profileSuffix := ""
	if explicitProfile != "" {
		profileSuffix = "&profile=" + urlQueryEscape(explicitProfile)
	}
	out := make([]map[string]any, 0, len(results))
	for _, res := range results {
		f := res.File
		plan, _, _ := s.playback.Plan(ctx, f.ID, profile)
		out = append(out, map[string]any{
			"file_id":           f.ID,
			"path":              f.Path,
			"version":           f.RelPath,
			"availability":      f.Availability,
			"playback_mode":     plan.Mode,
			"playback_reason":   plan.Reason,
			"playback_profile":  string(plan.Profile),
			"kind":              f.Kind,
			"title":             f.Title,
			"year":              f.Year,
			"show":              f.ShowTitle,
			"season":            f.Season,
			"episode":           f.Episode,
			"episode_end":       f.EpisodeEnd,
			"episode_title":     f.EpisodeTitle,
			"start_ms":          res.StartMS,
			"end_ms":            res.EndMS,
			"cue_start":         res.CueStart,
			"cue_end":           res.CueEnd,
			"matched":           joinCueText(res.Matched),
			"before":            joinCueText(res.Before),
			"after":             joinCueText(res.After),
			"subtitle_language": res.Source.Language,
			"source":            res.Source.Identity,
			"source_kind":       res.Source.Kind,
			"audio_languages":   audioLanguages(ctx, s, f.ID),
			"watch_url":         "/watch?file=" + strconv.FormatInt(f.ID, 10) + "&t=" + strconv.FormatInt(res.StartMS, 10) + profileSuffix,
			"score":             res.Score,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"query": q, "results": out})
}

func audioLanguages(ctx context.Context, s *Server, fileID int64) []string {
	langs, _ := s.st.AudioLanguages(ctx, fileID)
	return langs
}

func (s *Server) apiCoverage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	files, err := s.st.FilesWithStatus(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	coverage := store.Summarize(files)
	var lastScan any
	if scan, err := s.st.LastScan(ctx); err == nil {
		lastScan = scan
	}
	counts, _ := s.st.JobCounts(ctx)
	writeJSON(w, http.StatusOK, map[string]any{
		"coverage":   coverage,
		"last_scan":  lastScan,
		"job_counts": counts,
	})
}

func (s *Server) apiJobs(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var states []string
	if st := r.URL.Query().Get("state"); st != "" {
		states = strings.Split(st, ",")
	}
	limit := queryInt(r, "limit", 100)
	jobs, err := s.st.ListJobs(ctx, states, limit)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobs": jobs})
}

func (s *Server) apiScan(w http.ResponseWriter, r *http.Request) {
	queued, err := s.runner.EnqueueScan(r.Context(), "manual", true)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"queued": queued})
}

func (s *Server) apiReprocess(w http.ResponseWriter, r *http.Request) {
	fileID := formInt64(r, "file_id")
	file, err := s.st.GetFile(r.Context(), fileID)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "file not found"})
		return
	}
	if err := s.runner.EnqueueReprocess(r.Context(), file); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"queued": true, "file_id": fileID})
}

func (s *Server) apiSelection(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	fileID := formInt64(r, "file_id")
	sourceIDRaw := strings.TrimSpace(formValue(r, "source_id"))
	file, err := s.st.GetFile(ctx, fileID)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "file not found"})
		return
	}
	if sourceIDRaw == "" {
		// Keep the current source searchable while the queued job recomputes
		// the automatic choice.
		current, err := s.st.GetSelection(ctx, fileID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		if err := s.st.SetSelection(ctx, fileID, current.SourceID, "auto", "automatic reselection queued"); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		if err := s.runner.EnqueueReprocess(ctx, file); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"mode": "auto"})
		return
	}
	sourceID, err := strconv.ParseInt(sourceIDRaw, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad source_id"})
		return
	}
	src, err := s.st.GetSubtitleSource(ctx, sourceID)
	if err != nil || src.FileID != fileID {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "subtitle source not found for this file"})
		return
	}
	if !src.Candidate {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "v1 indexes English/undetermined text subtitles; this source is excluded"})
		return
	}
	if err := s.st.SetSelection(ctx, fileID, &sourceID, "manual", "manual override"); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	queued := false
	if src.Status != "indexed" {
		if err := s.runner.EnqueueReprocess(ctx, file); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		queued = true
	}
	writeJSON(w, http.StatusOK, map[string]any{"mode": "manual", "source_id": sourceID, "queued": queued})
}

type artifactStatus struct {
	ID       int64   `json:"id"`
	State    string  `json:"state"`
	Progress float64 `json:"progress"`
	Error    string  `json:"error,omitempty"`
	Bytes    int64   `json:"bytes,omitempty"`
	URL      string  `json:"url,omitempty"`
}

type playbackStatus struct {
	FileID        int64           `json:"file_id"`
	Profile       string          `json:"profile"`
	Mode          string          `json:"mode"`
	Reason        string          `json:"reason,omitempty"`
	Steps         []string        `json:"steps,omitempty"`
	VideoCodec    string          `json:"video_codec,omitempty"`
	AudioCodec    string          `json:"audio_codec,omitempty"`
	AudioLanguage string          `json:"audio_language,omitempty"`
	Ready         bool            `json:"ready"`
	MediaURL      string          `json:"media_url,omitempty"`
	PlaybackURL   string          `json:"playback_url,omitempty"`
	Artifact      *artifactStatus `json:"artifact,omitempty"`
}

func (s *Server) playbackStatusFor(r *http.Request, fileID int64, profileName string) playbackStatus {
	ctx := r.Context()
	plan, file, err := s.playback.Plan(ctx, fileID, profileName)
	if err != nil {
		return playbackStatus{FileID: fileID, Profile: profileName, Mode: "unsupported", Reason: err.Error()}
	}
	st := playbackStatus{
		FileID: fileID, Profile: string(plan.Profile), Mode: plan.Mode, Reason: plan.Reason,
		Steps: plan.Steps, VideoCodec: plan.VideoCodec, AudioCodec: plan.AudioCodec, AudioLanguage: plan.AudioLanguage,
	}
	switch plan.Mode {
	case "direct":
		st.Ready = true
		st.MediaURL = "/media/" + strconv.FormatInt(fileID, 10) + "?profile=" + string(plan.Profile)
	case "remux":
		key := store.ArtifactKey{FileID: fileID, Profile: string(plan.Profile), AudioIndex: plan.AudioIndex}
		if artifact, err := s.st.GetArtifact(ctx, key); err == nil {
			as := &artifactStatus{ID: artifact.ID, State: artifact.State, Progress: artifact.Progress, Error: artifact.Error, Bytes: artifact.Bytes}
			if s.playback.ArtifactUsable(file, plan, artifact) {
				as.URL = "/playback/" + strconv.FormatInt(artifact.ID, 10)
				st.Ready = true
				st.PlaybackURL = as.URL
			} else if artifact.State == "ready" {
				// The cache file disappeared or the output no longer matches
				// the current media/configuration. Report it as unusable so
				// the client asks for a re-prepare instead of opening it.
				if _, statErr := os.Stat(artifact.Path); statErr != nil {
					as.State = "missing"
				} else {
					as.State = "stale"
				}
			}
			st.Artifact = as
		} else {
			st.Artifact = &artifactStatus{State: "none"}
		}
	}
	return st
}

func (s *Server) apiPlaybackStatus(w http.ResponseWriter, r *http.Request) {
	fileID := queryInt64(r, "file", 0)
	profile := r.URL.Query().Get("profile")
	if profile == "" {
		profile = "chromium"
	}
	writeJSON(w, http.StatusOK, s.playbackStatusFor(r, fileID, profile))
}

func (s *Server) apiPlaybackPrepare(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	fileID := formInt64(r, "file")
	profile := formValue(r, "profile")
	if profile == "" {
		profile = "chromium"
	}
	plan, _, err := s.playback.Plan(ctx, fileID, profile)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	status := s.playbackStatusFor(r, fileID, profile)
	if plan.Mode == "remux" {
		jobID, err := s.runner.EnqueuePrepare(ctx, fileID, string(plan.Profile), plan.AudioIndex)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": status, "job_id": jobID})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": status})
}

func formValue(r *http.Request, name string) string {
	if err := r.ParseForm(); err != nil {
		return ""
	}
	return r.FormValue(name)
}

func formInt64(r *http.Request, name string) int64 {
	v := formValue(r, name)
	n, _ := strconv.ParseInt(v, 10, 64)
	return n
}
