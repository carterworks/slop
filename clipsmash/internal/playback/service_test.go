package playback

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"clipsmash/internal/config"
	"clipsmash/internal/probe"
	"clipsmash/internal/store"
)

func ffmpegAvailable(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}
}

func generate(t *testing.T, path string, extra ...string) {
	t.Helper()
	args := []string{"-y", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=2",
	}
	args = append(args, extra...)
	args = append(args, path)
	if out, err := exec.Command("ffmpeg", args...).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v\n%s", err, out)
	}
}

func catalogFile(t *testing.T, st *store.Store, path string) int64 {
	t.Helper()
	ctx := context.Background()
	res, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: "/media", Kind: "movie", RelPath: filepath.Base(path), Path: path,
		Size: 1, MtimeNS: 1, Title: "Test", Year: 2020, ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	pr, err := probe.Probe(ctx, "ffprobe", path)
	if err != nil {
		t.Fatal(err)
	}
	streams := make([]store.Stream, 0, len(pr.Streams))
	for _, s := range pr.Streams {
		streams = append(streams, store.Stream{
			FileID: res.ID, Index: s.Index, CodecType: s.CodecType, CodecName: s.CodecName,
			Language: s.Language, Title: s.Title, IsDefault: s.IsDefault,
			IsForced: s.IsForced, IsCommentary: s.IsCommentary, Channels: s.Channels,
			Width: s.Width, Height: s.Height,
		})
	}
	if err := st.ApplyProbe(ctx, res.ID, store.ProbeUpdate{
		DurationMS: pr.DurationMS,
		Container:  NormalizeContainer(pr.FormatName),
		Streams:    streams,
	}); err != nil {
		t.Fatal(err)
	}
	return res.ID
}

func TestServiceDirectPlayAndRemuxLifecycle(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	dir := t.TempDir()
	mp4 := filepath.Join(dir, "direct.mp4")
	generate(t, mp4, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest")
	directID := catalogFile(t, st, mp4)

	mkv := filepath.Join(dir, "remux.mkv")
	generate(t, mkv, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest")
	remuxID := catalogFile(t, st, mkv)

	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.CacheMaxBytes = 1 << 30
	svc := NewService(st, cfg, nil)

	// Direct play.
	path, plan, err := svc.DirectPath(ctx, directID, "chromium")
	if err != nil {
		t.Fatalf("direct: %v (plan %+v)", err, plan)
	}
	if path != mp4 {
		t.Fatalf("direct path = %s", path)
	}
	// The mkv must not be direct.
	if _, plan, err := svc.DirectPath(ctx, remuxID, "chromium"); err == nil || plan.Mode != "remux" {
		t.Fatalf("mkv direct check: err=%v plan=%+v", err, plan)
	}

	// Prepare the remux and observe progress.
	var sawProgress bool
	err = svc.Prepare(ctx, 0, remuxID, "chromium", -1, func(f float64, _ string) {
		if f > 0 {
			sawProgress = true
		}
	})
	if err != nil {
		t.Fatalf("prepare: %v", err)
	}
	if !sawProgress {
		t.Log("progress callback never saw a positive fraction (short file); tolerated")
	}
	plan, _, err = svc.Plan(ctx, remuxID, "chromium")
	if err != nil {
		t.Fatal(err)
	}
	artifact, err := st.GetArtifact(ctx, store.ArtifactKey{FileID: remuxID, Profile: "chromium", AudioIndex: plan.AudioIndex})
	if err != nil {
		t.Fatal(err)
	}
	if artifact.State != "ready" {
		t.Fatalf("artifact state = %s error=%q", artifact.State, artifact.Error)
	}
	if _, err := os.Stat(artifact.Path); err != nil {
		t.Fatalf("artifact file missing: %v", err)
	}
	out, err := probe.Probe(ctx, "ffprobe", artifact.Path)
	if err != nil {
		t.Fatal(err)
	}
	var videoCodec, audioCodec string
	for _, s := range out.Streams {
		switch s.CodecType {
		case "video":
			videoCodec = s.CodecName
		case "audio":
			audioCodec = s.CodecName
		}
	}
	if videoCodec != "h264" || audioCodec != "aac" {
		t.Fatalf("remux codecs = %s/%s, want h264/aac", videoCodec, audioCodec)
	}

	// A second prepare reuses the artifact rather than remuxing again.
	statBefore, _ := os.Stat(artifact.Path)
	if err := svc.Prepare(ctx, 0, remuxID, "chromium", -1, nil); err != nil {
		t.Fatal(err)
	}
	artifact2, _ := st.GetArtifact(ctx, store.ArtifactKey{FileID: remuxID, Profile: "chromium", AudioIndex: plan.AudioIndex})
	if artifact2.ID != artifact.ID {
		t.Fatalf("artifact row changed on reuse: %d -> %d", artifact.ID, artifact2.ID)
	}
	statAfter, _ := os.Stat(artifact2.Path)
	if statBefore.ModTime() != statAfter.ModTime() {
		t.Fatal("artifact was rewritten on reuse")
	}
}

func TestHEVCChromiumCaveatAndAudioIndexMapping(t *testing.T) {
	direct := []StreamInfo{
		{Index: 0, CodecType: "video", CodecName: "hevc"},
		{Index: 1, CodecType: "audio", CodecName: "aac"},
	}
	plan := PlanFor("mov,mp4,m4a,3gp,3g2,mj2", direct, ProfileChromium)
	if plan.Mode != "direct" {
		t.Fatalf("mode = %s (%s)", plan.Mode, plan.Reason)
	}
	found := false
	for _, step := range plan.Steps {
		if strings.Contains(step, "HEVC decoding in Chromium") {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing HEVC caveat: %v", plan.Steps)
	}
	// Safari gets no caveat.
	safari := PlanFor("mov,mp4,m4a,3gp,3g2,mj2", direct, ProfileSafari)
	for _, step := range safari.Steps {
		if strings.Contains(step, "HEVC decoding in Chromium") {
			t.Fatalf("safari plan has chromium caveat: %v", safari.Steps)
		}
	}

	// Multiple audio streams: Plan.AudioIndex is the global index; ffmpeg
	// needs the audio-relative position.
	multi := []StreamInfo{
		{Index: 0, CodecType: "video", CodecName: "h264"},
		{Index: 1, CodecType: "audio", CodecName: "aac"},
		{Index: 2, CodecType: "audio", CodecName: "eac3", Language: "eng"},
	}
	remux := PlanFor("matroska,webm", multi, ProfileChromium)
	if remux.Mode != "remux" {
		t.Fatalf("mode = %s (%s)", remux.Mode, remux.Reason)
	}
	if remux.AudioIndex != 2 {
		t.Fatalf("audio index = %d, want 2", remux.AudioIndex)
	}
	if rel := AudioRelativeIndex(multi, remux.AudioIndex); rel != 1 {
		t.Fatalf("relative audio index = %d, want 1", rel)
	}
	if rel := AudioRelativeIndex(multi, 0); rel != -1 {
		t.Fatalf("video index mapped to audio position %d", rel)
	}
}

func TestVP8WebMIsDeliveredDirectlyForChromium(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	p := filepath.Join(t.TempDir(), "vp8.webm")
	generate(t, p, "-c:v", "libvpx", "-deadline", "realtime", "-c:a", "libvorbis", "-shortest")
	id := catalogFile(t, st, p)
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	svc := NewService(st, cfg, nil)

	plan, _, err := svc.Plan(ctx, id, "chromium")
	if err != nil {
		t.Fatal(err)
	}
	if plan.Mode != "direct" || plan.VideoCodec != "vp8" {
		t.Fatalf("vp8 webm chromium plan = %s/%s (%s), want direct vp8", plan.Mode, plan.VideoCodec, plan.Reason)
	}
	path, _, err := svc.DirectPath(ctx, id, "chromium")
	if err != nil || path != p {
		t.Fatalf("vp8 direct path = %q err=%v, want %q", path, err, p)
	}
	// Safari cannot take VP8 and cannot remux it into MP4: report unsupported
	// rather than planning a guaranteed-failing remux.
	safari, _, err := svc.Plan(ctx, id, "safari")
	if err != nil {
		t.Fatal(err)
	}
	if safari.Mode != "unsupported" {
		t.Fatalf("vp8 webm safari plan = %s (%s), want unsupported", safari.Mode, safari.Reason)
	}
}

func TestSilentVideoRemuxesWithoutAudio(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	p := filepath.Join(t.TempDir(), "silent.mkv")
	generate(t, p, "-map", "0:v", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an")
	id := catalogFile(t, st, p)
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	svc := NewService(st, cfg, nil)
	plan, _, err := svc.Plan(ctx, id, "chromium")
	if err != nil {
		t.Fatal(err)
	}
	if plan.Mode != "remux" || plan.AudioIndex != -1 {
		t.Fatalf("silent plan = %s audio=%d, want remux/-1", plan.Mode, plan.AudioIndex)
	}
	if err := svc.Prepare(ctx, 0, id, "chromium", -1, nil); err != nil {
		t.Fatalf("silent remux: %v", err)
	}
	artifact, err := st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: -1})
	if err != nil {
		t.Fatal(err)
	}
	if artifact.State != "ready" {
		t.Fatalf("silent artifact state = %s error=%q", artifact.State, artifact.Error)
	}
	out, err := probe.Probe(ctx, "ffprobe", artifact.Path)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range out.Streams {
		if s.CodecType == "audio" {
			t.Fatalf("silent remux produced audio stream: %+v", out.Streams)
		}
	}
}

func TestNonDefaultSelectedAudioForcesRemux(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	p := filepath.Join(t.TempDir(), "multi.mp4")
	args := []string{"-y", "-v", "error",
		"-f", "lavfi", "-i", "color=duration=2:size=160x120:rate=10",
		"-f", "lavfi", "-i", "sine=duration=2:frequency=440",
		"-f", "lavfi", "-i", "sine=duration=2:frequency=880",
		"-map", "0:v", "-map", "1:a", "-map", "2:a",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
		"-metadata:s:a:0", "language=deu", "-metadata:s:a:1", "language=eng",
		"-disposition:a:0", "default", "-disposition:a:1", "0", p}
	if out, err := exec.Command("ffmpeg", args...).CombinedOutput(); err != nil {
		t.Fatalf("generate multi-audio: %v\n%s", err, out)
	}
	id := catalogFile(t, st, p)
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	svc := NewService(st, cfg, nil)

	plan, _, err := svc.Plan(ctx, id, "chromium")
	if err != nil {
		t.Fatal(err)
	}
	if plan.AudioIndex != 2 || plan.AudioLanguage != "eng" {
		t.Fatalf("selected audio = %d/%s, want english index 2", plan.AudioIndex, plan.AudioLanguage)
	}
	if plan.Mode != "remux" {
		t.Fatalf("non-default selected audio planned %s, want remux so the choice is honored", plan.Mode)
	}
	if err := svc.Prepare(ctx, 0, id, "chromium", -1, nil); err != nil {
		t.Fatalf("prepare: %v", err)
	}
	artifact, err := st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: plan.AudioIndex})
	if err != nil {
		t.Fatal(err)
	}
	out, err := probe.Probe(ctx, "ffprobe", artifact.Path)
	if err != nil {
		t.Fatal(err)
	}
	audioCount := 0
	for _, s := range out.Streams {
		if s.CodecType != "audio" {
			continue
		}
		audioCount++
		if s.Language != "eng" {
			t.Fatalf("artifact audio language = %q, want eng", s.Language)
		}
	}
	if audioCount != 1 {
		t.Fatalf("artifact has %d audio streams, want exactly the selected one", audioCount)
	}
}

func TestOversizedArtifactFailsWithoutSelfEviction(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	p := filepath.Join(t.TempDir(), "video.mkv")
	generate(t, p, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest")
	id := catalogFile(t, st, p)

	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.CacheMaxBytes = 1
	svc := NewService(st, cfg, nil)
	if err := svc.Prepare(ctx, 0, id, "chromium", -1, nil); err == nil {
		t.Fatal("oversized artifact preparation reported success")
	}
	artifacts, err := st.ListArtifactsByFile(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range artifacts {
		if a.State == "ready" {
			t.Fatalf("oversized artifact reported ready: %+v", a)
		}
		if _, statErr := os.Stat(a.Path); statErr == nil {
			t.Fatalf("oversized artifact file was left on disk: %s", a.Path)
		}
	}
}

func TestPerProfileArtifactsHaveDistinctPaths(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	res, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "a.mkv", Path: "/media/a.mkv", Size: 10, MtimeNS: 1, Title: "A", ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	file, err := st.GetFile(ctx, res.ID)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.CacheMaxBytes = 8
	svc := NewService(st, cfg, nil)

	pChromium := svc.CachePath(file, "chromium", 1, "eng")
	pSafari := svc.CachePath(file, "safari", 1, "eng")
	if pChromium == pSafari {
		t.Fatalf("profiles share a physical path: %s", pChromium)
	}
	for _, spec := range []struct {
		profile string
		path    string
	}{{"chromium", pChromium}, {"safari", pSafari}} {
		if err := os.MkdirAll(filepath.Dir(spec.path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(spec.path, []byte("123456"), 0o644); err != nil {
			t.Fatal(err)
		}
		aid, err := st.UpsertArtifact(ctx, store.ArtifactKey{FileID: res.ID, Profile: spec.profile, AudioIndex: 1}, spec.path, 10, 1)
		if err != nil {
			t.Fatal(err)
		}
		if err := st.SetArtifactState(ctx, aid, "ready", "", 1, 6); err != nil {
			t.Fatal(err)
		}
	}
	if err := svc.Evict(ctx); err != nil {
		t.Fatal(err)
	}
	remaining, err := st.LRUArtifacts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 1 {
		t.Fatalf("remaining artifacts = %d, want 1", len(remaining))
	}
	if _, err := os.Stat(remaining[0].Path); err != nil {
		t.Fatalf("surviving ready artifact has no file: %v", err)
	}
}

func TestServiceEvictsLRUOverBudget(t *testing.T) {
	ffmpegAvailable(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	dir := t.TempDir()

	ids := make([]int64, 0, 2)
	for i, name := range []string{"a.mkv", "b.mkv"} {
		path := filepath.Join(dir, name)
		generate(t, path, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest")
		ids = append(ids, catalogFile(t, st, path))
		_ = i
	}

	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.CacheMaxBytes = 1 << 30
	svc := NewService(st, cfg, nil)

	// Prepare the first artifact with a generous budget, then set the budget
	// to roughly one artifact and prepare the second: the LRU one must go.
	if err := svc.Prepare(ctx, 0, ids[0], "chromium", -1, nil); err != nil {
		t.Fatalf("prepare %d: %v", ids[0], err)
	}
	artifacts, err := st.LRUArtifacts(ctx)
	if err != nil || len(artifacts) != 1 {
		t.Fatalf("expected one artifact, got %+v err=%v", artifacts, err)
	}
	cfg.CacheMaxBytes = artifacts[0].Bytes
	svc = NewService(st, cfg, nil)
	if err := svc.Prepare(ctx, 0, ids[1], "chromium", -1, nil); err != nil {
		t.Fatalf("prepare %d: %v", ids[1], err)
	}
	artifacts, err = st.LRUArtifacts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(artifacts) != 1 {
		t.Fatalf("artifacts after eviction = %d, want 1", len(artifacts))
	}
	if artifacts[0].FileID != ids[1] {
		t.Fatalf("kept artifact for %d, want most recent %d", artifacts[0].FileID, ids[1])
	}
}
