package web

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"clipsmash/internal/config"
	"clipsmash/internal/jobs"
	"clipsmash/internal/playback"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
	"clipsmash/internal/subtitle"
)

func testServer(t *testing.T) (*Server, *store.Store, int64) {
	t.Helper()
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	res, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "Movie (2020)/Movie (2020).mkv",
		Path: "/media/Movie (2020)/Movie (2020).mkv", Size: 123, MtimeNS: 1,
		Title: "Movie", Year: 2020, ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	src, err := st.UpsertSubtitleSource(ctx, store.SubtitleSource{
		FileID: res.ID, Identity: "sidecar:subs.srt", Kind: "sidecar",
		Path: "/media/Movie (2020)/subs.srt", Format: "srt", Language: "en", Candidate: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetSelection(ctx, res.ID, &src, "auto", "test selection"); err != nil {
		t.Fatal(err)
	}
	cueSpecs := []struct {
		start, end int64
		text       string
	}{
		{1203000, 1205000, "I have a bad"},
		{1205000, 1208000, "feeling about this."},
	}
	var cues []store.Cue
	for i, c := range cueSpecs {
		cues = append(cues, store.Cue{Ord: i, StartMS: c.start, EndMS: c.end, Text: c.text, Norm: subtitle.NormalizeText(c.text)})
	}
	passages := search.BuildPassages(cues, search.PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	if err := st.ReplaceSourceIndex(ctx, src, cues, passages); err != nil {
		t.Fatal(err)
	}

	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	searchSvc := search.New(st, search.Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 100, MaxQueryTokens: 60})
	playbackSvc := playback.NewService(st, cfg, nil)
	runner := jobs.New(st, cfg, nil, nil, nil, playbackSvc)
	srv, err := New(st, cfg, searchSvc, playbackSvc, runner, nil)
	if err != nil {
		t.Fatal(err)
	}
	return srv, st, res.ID
}

func get(t *testing.T, h http.Handler, target string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, target, nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestSearchPageRendersPassage(t *testing.T) {
	srv, _, _ := testServer(t)
	h := srv.Handler()

	rec := get(t, h, "/search?q="+url.QueryEscape(`"bad feeling"`))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	body := rec.Body.String()
	for _, want := range []string{"I have a bad", "feeling about this.", "<mark>", "Subtitles: English", "Movie (2020)", "20:03"} {
		if !strings.Contains(body, want) {
			t.Errorf("search page missing %q", want)
		}
	}
	if strings.Contains(body, "audio transcription") == false {
		t.Errorf("search page should disclose subtitle-wording semantics")
	}
}

func TestResultViewDistinguishesAlternateFiles(t *testing.T) {
	srv, st, fid := testServer(t)
	ctx := context.Background()
	f, err := st.GetFile(ctx, fid)
	if err != nil {
		t.Fatal(err)
	}
	src, err := st.GetSubtitleSource(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	r := search.Result{File: f, Source: src, StartMS: 1000, Matched: []store.Cue{{Text: "hello"}}}
	a := srv.resultView(ctx, r)

	variant := *f
	variant.ID++
	variant.Path = "/media/Movie (2020)/Plex Versions/Optimized/Movie.mkv"
	variant.RelPath = "Movie (2020)/Plex Versions/Optimized/Movie.mkv"
	r.File = &variant
	b := srv.resultView(ctx, r)
	if a.VersionLabel == "" || a.VersionLabel == b.VersionLabel {
		t.Fatalf("alternate files are not distinguishable: %q vs %q", a.VersionLabel, b.VersionLabel)
	}
}

func TestSearchResultDisclosesPlaybackAvailability(t *testing.T) {
	srv, st, fid := testServer(t)
	ctx := context.Background()
	// A missing file is labeled as such even though its text stays searchable.
	if _, err := st.DB().ExecContext(ctx, "UPDATE media_files SET availability='missing' WHERE id=?", fid); err != nil {
		t.Fatal(err)
	}
	body := get(t, srv.Handler(), "/search?q=bad").Body.String()
	if !strings.Contains(body, "Movie (2020)") || !strings.Contains(body, "media missing") {
		t.Fatalf("missing result not labeled; body:\n%s", body)
	}

	// An unsupported video codec is disclosed before opening the player.
	if _, err := st.DB().ExecContext(ctx, "UPDATE media_files SET availability='present' WHERE id=?", fid); err != nil {
		t.Fatal(err)
	}
	if err := st.ApplyProbe(ctx, fid, store.ProbeUpdate{Container: "avi", Streams: []store.Stream{
		{Index: 0, CodecType: "video", CodecName: "mpeg4"},
	}}); err != nil {
		t.Fatal(err)
	}
	body = get(t, srv.Handler(), "/search?q=bad").Body.String()
	if !strings.Contains(body, "unsupported in Chromium") {
		t.Fatalf("unsupported result not labeled; body:\n%s", body)
	}
}

func TestSearchAPIReturnsTimestampAndLanguage(t *testing.T) {
	srv, _, fileID := testServer(t)
	h := srv.Handler()
	rec := get(t, h, "/api/search?q="+url.QueryEscape("bad feeling"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var payload struct {
		Results []struct {
			FileID           int64  `json:"file_id"`
			StartMS          int64  `json:"start_ms"`
			Matched          string `json:"matched"`
			SubtitleLanguage string `json:"subtitle_language"`
			WatchURL         string `json:"watch_url"`
		} `json:"results"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Results) != 1 {
		t.Fatalf("results = %d, want 1", len(payload.Results))
	}
	r := payload.Results[0]
	if r.FileID != fileID || r.StartMS != 1203000 {
		t.Fatalf("result = %+v", r)
	}
	if r.SubtitleLanguage != "en" {
		t.Fatalf("language = %q", r.SubtitleLanguage)
	}
	if !strings.Contains(r.Matched, "bad") || !strings.Contains(r.Matched, "feeling") {
		t.Fatalf("matched = %q", r.Matched)
	}
}

func TestWatchPageRendersPassageAndPlayer(t *testing.T) {
	srv, _, fileID := testServer(t)
	h := srv.Handler()
	rec := get(t, h, "/watch?file="+urlInt(fileID)+"&t=1203000&c0=0&c1=1")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	body := rec.Body.String()
	for _, want := range []string{"data-player", "Jump to match", "I have a bad", "feeling about this.", `data-file="` + urlInt(fileID) + `"`} {
		if !strings.Contains(body, want) {
			t.Errorf("watch page missing %q", want)
		}
	}
}

func TestLibraryAndFilePagesRender(t *testing.T) {
	srv, _, fileID := testServer(t)
	h := srv.Handler()
	rec := get(t, h, "/library")
	if rec.Code != http.StatusOK {
		t.Fatalf("library status = %d", rec.Code)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "searchable") || !strings.Contains(body, "Movie") {
		t.Fatalf("library page content: %s", truncateBody(body))
	}
	rec = get(t, h, "/file/"+urlInt(fileID))
	if rec.Code != http.StatusOK {
		t.Fatalf("file status = %d", rec.Code)
	}
	body = rec.Body.String()
	for _, want := range []string{"Subtitle sources", "sidecar", "Playback (Chromium)"} {
		if !strings.Contains(body, want) {
			t.Errorf("file page missing %q", want)
		}
	}
}

func TestPlaybackStatusUnsupportedForFakePath(t *testing.T) {
	srv, _, fileID := testServer(t)
	h := srv.Handler()
	rec := get(t, h, "/api/playback/status?file="+urlInt(fileID)+"&profile=chromium")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var status playbackStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	// The fixture has no streams, so the plan must be explicitly unsupported
	// rather than silently attempting playback.
	if status.Mode != "unsupported" || status.Reason == "" {
		t.Fatalf("status = %+v", status)
	}
}

func TestSelectionAndReprocessAPIs(t *testing.T) {
	srv, st, fileID := testServer(t)
	ctx := context.Background()
	h := srv.Handler()

	// Add a second candidate source and switch to it manually.
	second, err := st.UpsertSubtitleSource(ctx, store.SubtitleSource{
		FileID: fileID, Identity: "embedded:4", Kind: "embedded", Format: "subrip", Language: "en", Candidate: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	form := url.Values{"file_id": {strconv.FormatInt(fileID, 10)}, "source_id": {strconv.FormatInt(second, 10)}}
	req := httptest.NewRequest(http.MethodPost, "/api/selection", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("selection status = %d body=%s", rec.Code, rec.Body.String())
	}
	sel, err := st.GetSelection(ctx, fileID)
	if err != nil || sel.SourceID == nil || *sel.SourceID != second || sel.Mode != "manual" {
		t.Fatalf("selection = %+v err=%v", sel, err)
	}

	// Automatic reselection keeps the current source searchable while the
	// background job recomputes the choice.
	form = url.Values{"file_id": {strconv.FormatInt(fileID, 10)}, "source_id": {""}}
	req = httptest.NewRequest(http.MethodPost, "/api/selection", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("auto selection status = %d body=%s", rec.Code, rec.Body.String())
	}
	sel, _ = st.GetSelection(ctx, fileID)
	if sel.Mode != "auto" || sel.SourceID == nil || *sel.SourceID != second {
		t.Fatalf("auto selection = %+v, want current source preserved", sel)
	}

	// Reprocess queues an ingest job for the file.
	form = url.Values{"file_id": {strconv.FormatInt(fileID, 10)}}
	req = httptest.NewRequest(http.MethodPost, "/api/reprocess", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("reprocess status = %d body=%s", rec.Code, rec.Body.String())
	}
	active, err := st.HasActiveJob(ctx, "ingest")
	if err != nil || !active {
		t.Fatalf("ingest job not queued: active=%v err=%v", active, err)
	}
}

func urlInt(v int64) string {
	return strconv.FormatInt(v, 10)
}

func truncateBody(s string) string {
	if len(s) > 400 {
		return s[:400]
	}
	return s
}
