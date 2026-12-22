package playback

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clipsmash/internal/config"
	"clipsmash/internal/store"
)

// TestRemuxReasonDoesNotClaimMissingStreams is the F9 regression: valid media
// that plans a remux must not carry the initial "no video or audio streams
// found" placeholder in its explanation.
func TestRemuxReasonDoesNotClaimMissingStreams(t *testing.T) {
	const placeholder = "no video or audio streams found"
	cases := []struct {
		name      string
		container string
		streams   []StreamInfo
		profile   Profile
		wantMode  string
	}{
		{
			name:      "container conversion",
			container: "matroska,webm",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "h264"},
				{Index: 1, CodecType: "audio", CodecName: "aac"},
			},
			profile:  ProfileChromium,
			wantMode: "remux",
		},
		{
			name:      "audio conversion",
			container: "matroska,webm",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "h264"},
				{Index: 1, CodecType: "audio", CodecName: "ac3"},
			},
			profile:  ProfileChromium,
			wantMode: "remux",
		},
		{
			name:      "non-default audio selection",
			container: "matroska,webm",
			streams: []StreamInfo{
				{Index: 0, CodecType: "video", CodecName: "h264"},
				{Index: 1, CodecType: "audio", CodecName: "aac", Language: "deu", IsDefault: true},
				{Index: 2, CodecType: "audio", CodecName: "aac", Language: "eng"},
			},
			profile:  ProfileChromium,
			wantMode: "remux",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			plan := PlanFor(tc.container, tc.streams, tc.profile)
			if plan.Mode != tc.wantMode {
				t.Fatalf("mode = %s (%s), want %s", plan.Mode, plan.Reason, tc.wantMode)
			}
			if strings.Contains(plan.Reason, placeholder) {
				t.Fatalf("remux reason claims missing streams: %q", plan.Reason)
			}
			if plan.Reason == "" {
				t.Fatalf("remux plan has no explanation")
			}
		})
	}

	// The placeholder is used only when there really is no stream.
	empty := PlanFor("matroska", nil, ProfileChromium)
	if empty.Mode != "unsupported" || !strings.Contains(empty.Reason, placeholder) {
		t.Fatalf("stream-less plan = %s/%q, want unsupported with the placeholder", empty.Mode, empty.Reason)
	}
	audioOnly := PlanFor("matroska", []StreamInfo{{Index: 0, CodecType: "audio", CodecName: "aac"}}, ProfileChromium)
	if audioOnly.Mode != "unsupported" || !strings.Contains(audioOnly.Reason, "no video stream") {
		t.Fatalf("audio-only plan = %s/%q", audioOnly.Mode, audioOnly.Reason)
	}
}

// TestPreparePublishGuardRemovesOrphan is the F6 regression: if the artifact
// row is removed while a preparation is running, publication must fail and the
// just-produced output must be deleted rather than left untracked and reported
// ready.
func TestPreparePublishGuardRemovesOrphan(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	p := filepath.Join(t.TempDir(), "original.mkv")
	generate(t, p, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest")
	id := catalogFile(t, st, p)
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	svc := NewService(st, cfg, nil)
	// Force the final progress report through the one-second throttle so the
	// invalidation interleaving is deterministic for this short fixture.
	if _, err := st.DB().ExecContext(ctx, "UPDATE media_files SET duration_ms=1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	invalidated := false
	err = svc.Prepare(ctx, 0, id, "chromium", -1, func(f float64, detail string) {
		if invalidated || detail != "remuxing" {
			return
		}
		invalidated = true
		// Simulate a concurrent invalidation that removes the owner's row
		// (e.g. startup cleanup or an operator removing the artifact).
		rows, err := st.ListArtifactsByFile(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		for _, a := range rows {
			if err := st.DeleteArtifact(ctx, a.ID); err != nil {
				t.Fatal(err)
			}
			_ = os.Remove(a.Path)
		}
	})
	if !invalidated {
		t.Fatal("progress failpoint was not reached")
	}
	if err == nil {
		t.Fatal("Prepare reported success after losing ownership of its artifact row")
	}
	rows, err := st.ListArtifactsByFile(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 0 {
		t.Fatalf("artifact rows after invalidation = %+v, want none", rows)
	}
	files, err := filepath.Glob(filepath.Join(cfg.DataDir, "playback", "*.mp4"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 0 {
		t.Fatalf("orphan playback output left behind: %v", files)
	}
}
