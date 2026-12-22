package web

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"clipsmash/internal/jobs"
	"clipsmash/internal/playback"
	"clipsmash/internal/store"
)

// TestArtifactFreshnessDisclosedThroughHTTP is the F3 regression at the HTTP
// boundary: status, artifact serving and prepare-enqueue must all agree on the
// shared currentness predicate after an output-configuration or media change.
func TestArtifactFreshnessDisclosedThroughHTTP(t *testing.T) {
	for _, change := range []string{"config", "media"} {
		t.Run(change, func(t *testing.T) {
			srv, st, fid := testServer(t)
			ctx := context.Background()
			if err := st.ApplyProbe(ctx, fid, store.ProbeUpdate{Container: "matroska", Streams: []store.Stream{
				{Index: 0, CodecType: "video", CodecName: "h264"},
				{Index: 1, CodecType: "audio", CodecName: "ac3"},
			}}); err != nil {
				t.Fatal(err)
			}
			f, err := st.GetFile(ctx, fid)
			if err != nil {
				t.Fatal(err)
			}
			p := srv.playback.CachePath(f, "chromium", 1, "")
			if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte("old artifact bytes"), 0o644); err != nil {
				t.Fatal(err)
			}
			aid, err := st.UpsertArtifact(ctx, store.ArtifactKey{FileID: fid, Profile: "chromium", AudioIndex: 1}, p, f.Size, f.MtimeNS)
			if err != nil {
				t.Fatal(err)
			}
			if err := st.SetArtifactState(ctx, aid, "ready", "", 1, 18); err != nil {
				t.Fatal(err)
			}
			jid, err := srv.runner.EnqueuePrepare(ctx, fid, "chromium", 1)
			if err != nil {
				t.Fatal(err)
			}
			if err := st.CompleteJob(ctx, jid, "ready"); err != nil {
				t.Fatal(err)
			}

			// A current artifact serves in full and for a byte range.
			rec := get(t, srv.Handler(), "/playback/"+strconv.FormatInt(aid, 10))
			if rec.Code != 200 || rec.Body.String() != "old artifact bytes" {
				t.Fatalf("current artifact: code=%d body=%q", rec.Code, rec.Body.String())
			}
			rangeReq := httptest.NewRequest("GET", "/playback/"+strconv.FormatInt(aid, 10), nil)
			rangeReq.Header.Set("Range", "bytes=0-2")
			rangeRec := httptest.NewRecorder()
			srv.Handler().ServeHTTP(rangeRec, rangeReq)
			if rangeRec.Code != 206 || rangeRec.Body.String() != "old" {
				t.Fatalf("range request: code=%d body=%q", rangeRec.Code, rangeRec.Body.String())
			}

			if change == "config" {
				cfg := srv.cfg
				cfg.AudioBitrate = "64k"
				srv.playback = playback.NewService(st, cfg, nil)
				srv.runner = jobs.New(st, cfg, nil, nil, nil, srv.playback)
			} else {
				if _, err := st.DB().ExecContext(ctx, "UPDATE media_files SET size=size+1, mtime_ns=mtime_ns+1, probe_state='pending' WHERE id=?", fid); err != nil {
					t.Fatal(err)
				}
			}

			status := srv.playbackStatusFor(httptest.NewRequest("GET", "/", nil), fid, "chromium")
			if status.Ready {
				t.Fatalf("stale %s artifact advertised ready: %+v", change, status)
			}
			rec = get(t, srv.Handler(), "/playback/"+strconv.FormatInt(aid, 10))
			if rec.Code == 200 {
				t.Fatalf("stale %s artifact served: %q", change, rec.Body.String())
			}
			if _, err := srv.runner.EnqueuePrepare(ctx, fid, "chromium", 1); err != nil {
				t.Fatal(err)
			}
			job, err := st.GetJob(ctx, jid)
			if err != nil {
				t.Fatal(err)
			}
			if job.State != "pending" {
				t.Fatalf("changed %s artifact job = %s, want pending", change, job.State)
			}
		})
	}
}

// TestSearchDisclosesTargetProfile is the F8 regression: search results and the
// API must disclose availability for the profile the client will actually use,
// with missing-file precedence.
func TestSearchDisclosesTargetProfile(t *testing.T) {
	srv, st, fid := testServer(t)
	ctx := context.Background()
	if err := st.ApplyProbe(ctx, fid, store.ProbeUpdate{Container: "matroska", Streams: []store.Stream{
		{Index: 0, CodecType: "video", CodecName: "vp9"},
	}}); err != nil {
		t.Fatal(err)
	}
	const iphoneUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"

	// The API honors the requested profile and reports Safari's own verdict.
	req := httptest.NewRequest("GET", "/api/search?q=bad&profile=safari", nil)
	req.Header.Set("User-Agent", iphoneUA)
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	body := rec.Body.String()
	if !strings.Contains(body, `"playback_profile":"safari"`) || !strings.Contains(body, `"playback_mode":"unsupported"`) {
		t.Fatalf("Safari search API did not disclose Safari status: %s", body)
	}

	// The HTML page infers Safari from the user agent.
	req = httptest.NewRequest("GET", "/search?q=bad", nil)
	req.Header.Set("User-Agent", iphoneUA)
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if !strings.Contains(rec.Body.String(), "unsupported in Safari") {
		t.Fatalf("Safari search page did not disclose Safari status:\n%s", rec.Body.String())
	}

	// Chromium keeps its own label for the same VP9 file (it can remux it).
	rec = get(t, srv.Handler(), "/search?q=bad")
	if !strings.Contains(rec.Body.String(), "prepares on demand in Chromium") {
		t.Fatalf("Chromium search page lost its label:\n%s", rec.Body.String())
	}

	// Missing media takes precedence over profile-specific codec disclosure.
	if _, err := st.DB().ExecContext(ctx, "UPDATE media_files SET availability='missing' WHERE id=?", fid); err != nil {
		t.Fatal(err)
	}
	req = httptest.NewRequest("GET", "/search?q=bad", nil)
	req.Header.Set("User-Agent", iphoneUA)
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if !strings.Contains(rec.Body.String(), "media missing") {
		t.Fatalf("missing media did not take precedence:\n%s", rec.Body.String())
	}
}
