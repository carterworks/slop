package playback

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

// requireTool returns the path to a required external tool or skips the test.
func requireTool(t *testing.T, name string) string {
	t.Helper()
	path, err := exec.LookPath(name)
	if err != nil {
		t.Skipf("%s not on PATH; skipping integration test", name)
	}
	return path
}

// makeFixture generates a two-second 160x120 H.264 test clip with the given
// audio encoder. It skips when the host cannot produce the fixture.
func makeFixture(t *testing.T, ffmpeg, dir, name, audioCodec string) string {
	t.Helper()
	out := filepath.Join(dir, name)
	cmd := exec.Command(ffmpeg,
		"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=15",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=2",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", audioCodec,
		"-shortest",
		out,
	)
	if combined, err := cmd.CombinedOutput(); err != nil {
		t.Skipf("cannot generate %s fixture with %s audio: %v: %s", name, audioCodec, err, combined)
	}
	return out
}

// probeField reads one ffprobe value. stream is a stream specifier such as
// "v:0" or "a:0"; empty selects the format-level entry.
func probeField(t *testing.T, ffprobe, input, entries, stream string) string {
	t.Helper()
	args := []string{"-v", "error"}
	if stream != "" {
		args = append(args, "-select_streams", stream)
	}
	args = append(args, "-show_entries", entries, "-of", "default=noprint_wrappers=1:nokey=1", input)
	out, err := exec.Command(ffprobe, args...).Output()
	if err != nil {
		t.Fatalf("ffprobe %s: %v", input, err)
	}
	return strings.TrimSpace(string(out))
}

func TestBuildRemuxArgs(t *testing.T) {
	opts := RemuxOptions{Input: "/in.mkv", Output: "/out.mp4", AudioIndex: 1, CopyAudio: true}
	got := buildRemuxArgs(opts, defaultAudioBitrate, "/out.mp4.part")
	want := []string{
		"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-i", "/in.mkv",
		"-map", "0:v:0",
		"-map", "0:a:1",
		"-map_chapters", "-1",
		"-c:v", "copy",
		"-c:a", "copy",
		"-movflags", "+faststart",
		"-progress", "pipe:1",
		"-nostats",
		"-f", "mp4",
		"/out.mp4.part",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("copy args = %q, want %q", got, want)
	}

	opts.CopyAudio = false
	opts.DownmixToStereo = true
	got = buildRemuxArgs(opts, "160k", "/out.mp4.part")
	want = []string{
		"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-i", "/in.mkv",
		"-map", "0:v:0",
		"-map", "0:a:1",
		"-map_chapters", "-1",
		"-c:v", "copy",
		"-c:a", "aac",
		"-b:a", "160k",
		"-ac", "2",
		"-movflags", "+faststart",
		"-progress", "pipe:1",
		"-nostats",
		"-f", "mp4",
		"/out.mp4.part",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("convert args = %q, want %q", got, want)
	}
}

func TestTailBuffer(t *testing.T) {
	var b tailBuffer
	b.max = 8
	if _, err := b.Write([]byte("abcdefghij")); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if got, want := b.String(), "cdefghij"; got != want {
		t.Errorf("String() = %q, want %q", got, want)
	}
	if _, err := b.Write([]byte("klm")); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if got, want := b.String(), "fghijklm"; got != want {
		t.Errorf("String() = %q, want %q", got, want)
	}
}

func TestRemuxValidation(t *testing.T) {
	cases := []struct {
		name string
		opts RemuxOptions
		want string
	}{
		{
			name: "empty input",
			opts: RemuxOptions{Output: "out.mp4"},
			want: "input",
		},
		{
			name: "empty output",
			opts: RemuxOptions{Input: "in.mkv"},
			want: "output",
		},
		{
			name: "invalid negative audio index",
			opts: RemuxOptions{Input: "in.mkv", Output: "out.mp4", AudioIndex: -2},
			want: "audio index",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := Remux(context.Background(), tc.opts)
			if err == nil {
				t.Fatal("Remux returned nil error")
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error %q does not mention %q", err, tc.want)
			}
		})
	}
}

func TestRemuxCopyAudio(t *testing.T) {
	ffmpeg := requireTool(t, "ffmpeg")
	ffprobe := requireTool(t, "ffprobe")
	dir := t.TempDir()
	input := makeFixture(t, ffmpeg, dir, "source.mkv", "aac")
	// The nested directory also exercises parent directory creation.
	output := filepath.Join(dir, "nested", "out.mp4")

	var calls int
	var last float64
	err := Remux(context.Background(), RemuxOptions{
		FFmpegPath: ffmpeg,
		Input:      input,
		Output:     output,
		AudioIndex: 0,
		CopyAudio:  true,
		DurationMS: 2000,
		Progress: func(fraction float64) {
			calls++
			if fraction < 0 || fraction > 1 {
				t.Errorf("progress fraction %v outside [0,1]", fraction)
			}
			last = fraction
		},
	})
	if err != nil {
		t.Fatalf("Remux: %v", err)
	}
	if calls == 0 {
		t.Error("Progress was never called")
	}
	if last < 0.5 {
		t.Errorf("last progress fraction = %v, want >= 0.5", last)
	}
	after := calls
	time.Sleep(50 * time.Millisecond)
	if calls != after {
		t.Errorf("Progress called after Remux returned (%d -> %d)", after, calls)
	}
	if _, err := os.Stat(output); err != nil {
		t.Fatalf("output missing: %v", err)
	}
	if _, err := os.Stat(output + ".part"); !os.IsNotExist(err) {
		t.Errorf("part file still exists (stat err = %v)", err)
	}

	if got := probeField(t, ffprobe, output, "stream=codec_name", "v:0"); got != "h264" {
		t.Errorf("video codec = %q, want h264", got)
	}
	if got := probeField(t, ffprobe, output, "stream=codec_name", "a:0"); got != "aac" {
		t.Errorf("audio codec = %q, want aac", got)
	}
	durStr := probeField(t, ffprobe, output, "format=duration", "")
	dur, err := strconv.ParseFloat(durStr, 64)
	if err != nil {
		t.Fatalf("parse duration %q: %v", durStr, err)
	}
	if dur < 1.5 || dur > 2.5 {
		t.Errorf("duration = %vs, want ~2s", dur)
	}

	data, err := os.ReadFile(output)
	if err != nil {
		t.Fatalf("read output: %v", err)
	}
	moov := bytes.Index(data, []byte("moov"))
	mdat := bytes.Index(data, []byte("mdat"))
	if moov < 0 || mdat < 0 {
		t.Fatalf("output lacks moov (%d) or mdat (%d) atoms", moov, mdat)
	}
	if moov > mdat {
		t.Errorf("faststart violated: moov at %d after mdat at %d", moov, mdat)
	}
}

func TestRemuxMP4Input(t *testing.T) {
	ffmpeg := requireTool(t, "ffmpeg")
	ffprobe := requireTool(t, "ffprobe")
	dir := t.TempDir()
	input := makeFixture(t, ffmpeg, dir, "source.mp4", "aac")
	output := filepath.Join(dir, "out.mp4")

	err := Remux(context.Background(), RemuxOptions{
		FFmpegPath: ffmpeg,
		Input:      input,
		Output:     output,
		AudioIndex: 0,
		CopyAudio:  true,
	})
	if err != nil {
		t.Fatalf("Remux: %v", err)
	}
	if got := probeField(t, ffprobe, output, "stream=codec_name", "v:0"); got != "h264" {
		t.Errorf("video codec = %q, want h264", got)
	}
	if got := probeField(t, ffprobe, output, "stream=codec_name", "a:0"); got != "aac" {
		t.Errorf("audio codec = %q, want aac", got)
	}
}

func TestRemuxConvertsAudioToAAC(t *testing.T) {
	ffmpeg := requireTool(t, "ffmpeg")
	ffprobe := requireTool(t, "ffprobe")
	dir := t.TempDir()
	input := makeFixture(t, ffmpeg, dir, "ac3-source.mkv", "ac3")
	output := filepath.Join(dir, "converted.mp4")

	err := Remux(context.Background(), RemuxOptions{
		FFmpegPath:      ffmpeg,
		Input:           input,
		Output:          output,
		AudioIndex:      0,
		CopyAudio:       false,
		AudioBitrate:    "128k",
		DownmixToStereo: true,
		DurationMS:      2000,
	})
	if err != nil {
		t.Fatalf("Remux: %v", err)
	}
	if got := probeField(t, ffprobe, output, "stream=codec_name", "v:0"); got != "h264" {
		t.Errorf("video codec = %q, want h264", got)
	}
	if got := probeField(t, ffprobe, output, "stream=codec_name", "a:0"); got != "aac" {
		t.Errorf("audio codec = %q, want aac", got)
	}
	if got := probeField(t, ffprobe, output, "stream=channels", "a:0"); got != "2" {
		t.Errorf("audio channels = %q, want 2", got)
	}
}

func TestRemuxCanceledBeforeStart(t *testing.T) {
	ffmpeg := requireTool(t, "ffmpeg")
	dir := t.TempDir()
	output := filepath.Join(dir, "out.mp4")

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	err := Remux(ctx, RemuxOptions{
		FFmpegPath: ffmpeg,
		Input:      filepath.Join(dir, "never-used.mkv"),
		Output:     output,
		AudioIndex: 0,
		CopyAudio:  true,
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
	assertNoFile(t, output)
	assertNoFile(t, output+".part")
}

func TestRemuxCanceledDuring(t *testing.T) {
	ffmpeg := requireTool(t, "ffmpeg")
	dir := t.TempDir()
	input := makeFixture(t, ffmpeg, dir, "source.mkv", "aac")
	output := filepath.Join(dir, "out.mp4")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Canceling from the progress callback guarantees the cancellation
	// happens while Remux is still running without relying on timing.
	err := Remux(ctx, RemuxOptions{
		FFmpegPath: ffmpeg,
		Input:      input,
		Output:     output,
		AudioIndex: 0,
		CopyAudio:  true,
		DurationMS: 2000,
		Progress:   func(float64) { cancel() },
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
	assertNoFile(t, output)
	assertNoFile(t, output+".part")
}

func TestRemuxFailureRemovesPart(t *testing.T) {
	ffmpeg := requireTool(t, "ffmpeg")
	dir := t.TempDir()
	output := filepath.Join(dir, "out.mp4")

	err := Remux(context.Background(), RemuxOptions{
		FFmpegPath: ffmpeg,
		Input:      filepath.Join(dir, "missing.mkv"),
		Output:     output,
		AudioIndex: 0,
		CopyAudio:  true,
	})
	if err == nil {
		t.Fatal("Remux returned nil error for a missing input")
	}
	if !strings.Contains(err.Error(), "ffmpeg") {
		t.Errorf("error %q does not mention ffmpeg", err)
	}
	assertNoFile(t, output)
	assertNoFile(t, output+".part")
}

func assertNoFile(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("file %s should not exist (stat err = %v)", path, err)
	}
}
