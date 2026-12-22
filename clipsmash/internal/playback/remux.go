package playback

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	defaultAudioBitrate = "192k"
	stderrLimit         = 16 << 10
)

// RemuxOptions configures Remux.
type RemuxOptions struct {
	// FFmpegPath is the ffmpeg executable. Empty means "ffmpeg" on PATH.
	FFmpegPath string
	// Input is the source media path.
	Input string
	// Output is the final artifact path. Remux writes Output+".part" and
	// renames it into place on success.
	Output string
	// AudioIndex selects the audio stream by its 0-based position among the
	// audio streams (ffmpeg -map 0:a:AudioIndex). A value of -1 means the
	// source has no audio: the remux stays video-only.
	AudioIndex int
	// CopyAudio stream-copies the selected audio. When false the audio is
	// re-encoded to AAC at AudioBitrate.
	CopyAudio bool
	// AudioBitrate is the AAC bitrate used when converting. Empty means
	// "192k".
	AudioBitrate string
	// DownmixToStereo adds -ac 2 when converting audio.
	DownmixToStereo bool
	// DurationMS is the source duration used to compute progress fractions.
	// Values <= 0 mean the duration is unknown; progress is not reported.
	DurationMS int64
	// Progress receives the remux fraction in [0, 1]. It may be nil and is
	// never called after Remux returns.
	Progress func(fraction float64)
}

// Remux stream-copies the first video stream and the selected audio stream of
// Input into an MP4 at Output, converting the audio to AAC when CopyAudio is
// false. The video stream is never re-encoded.
//
// The output is written to Output+".part" and renamed into place only after
// ffmpeg succeeds; the part file is removed on any failure or cancellation.
// Cancellation is controlled entirely by ctx, and the ffmpeg process is always
// waited on so it cannot leak when the context ends.
func Remux(ctx context.Context, opts RemuxOptions) error {
	if opts.Input == "" {
		return errors.New("remux: input path is required")
	}
	if opts.Output == "" {
		return errors.New("remux: output path is required")
	}
	if opts.AudioIndex < -1 {
		return fmt.Errorf("remux: audio index must be >= -1, got %d", opts.AudioIndex)
	}
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("remux canceled: %w", err)
	}

	ffmpegPath := opts.FFmpegPath
	if ffmpegPath == "" {
		ffmpegPath = "ffmpeg"
	}
	bitrate := opts.AudioBitrate
	if bitrate == "" {
		bitrate = defaultAudioBitrate
	}

	if dir := filepath.Dir(opts.Output); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("remux: create output directory: %w", err)
		}
	}

	partPath := opts.Output + ".part"
	succeeded := false
	defer func() {
		if !succeeded {
			os.Remove(partPath)
		}
	}()

	cmd := exec.CommandContext(ctx, ffmpegPath, buildRemuxArgs(opts, bitrate, partPath)...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("remux: open progress pipe: %w", err)
	}
	var stderr tailBuffer
	stderr.max = stderrLimit
	cmd.Stderr = &stderr

	if err := cmd.Start(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return fmt.Errorf("remux canceled: %w", ctxErr)
		}
		return fmt.Errorf("remux: start ffmpeg: %w", err)
	}

	scanErr := scanProgress(stdout, opts.DurationMS, opts.Progress)
	waitErr := cmd.Wait()

	if ctxErr := ctx.Err(); ctxErr != nil {
		return fmt.Errorf("remux canceled: %w", ctxErr)
	}
	if waitErr != nil {
		return remuxError(waitErr, stderr.String())
	}
	if scanErr != nil {
		return remuxError(fmt.Errorf("read progress output: %w", scanErr), stderr.String())
	}
	if err := os.Rename(partPath, opts.Output); err != nil {
		return fmt.Errorf("remux: finalize output: %w", err)
	}
	succeeded = true
	return nil
}

// buildRemuxArgs returns the ffmpeg argument vector. Arguments are never passed
// through a shell.
func buildRemuxArgs(opts RemuxOptions, bitrate, partPath string) []string {
	args := []string{
		"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-i", opts.Input,
		"-map", "0:v:0",
	}
	if opts.AudioIndex >= 0 {
		args = append(args, "-map", fmt.Sprintf("0:a:%d", opts.AudioIndex))
	}
	// FFmpeg 9's MP4 muxer represents chapters as an extra timed-text track;
	// v1 seeking is time-based, so drop them.
	args = append(args, "-map_chapters", "-1", "-c:v", "copy")
	if opts.AudioIndex >= 0 {
		if opts.CopyAudio {
			args = append(args, "-c:a", "copy")
		} else {
			args = append(args, "-c:a", "aac", "-b:a", bitrate)
			if opts.DownmixToStereo {
				args = append(args, "-ac", "2")
			}
		}
	}
	args = append(args,
		"-movflags", "+faststart",
		"-progress", "pipe:1",
		"-nostats",
		"-f", "mp4",
		partPath,
	)
	return args
}

// scanProgress drains ffmpeg -progress output, reporting fractions computed
// from out_time_us/out_time_ms (both microseconds). It blocks until r reaches
// EOF, so no progress call can outlive Remux.
func scanProgress(r io.Reader, durationMS int64, progress func(float64)) error {
	if progress == nil || durationMS <= 0 {
		_, err := io.Copy(io.Discard, r)
		return err
	}
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64<<10), 1<<20)
	for scanner.Scan() {
		key, value, ok := strings.Cut(scanner.Text(), "=")
		if !ok || (key != "out_time_us" && key != "out_time_ms") {
			continue
		}
		micros, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
		if err != nil {
			continue
		}
		fraction := float64(micros) / float64(durationMS*1000)
		switch {
		case fraction < 0:
			fraction = 0
		case fraction > 1:
			fraction = 1
		}
		progress(fraction)
	}
	return scanner.Err()
}

// remuxError formats an ffmpeg failure with the exit status and stderr tail.
func remuxError(cause error, stderr string) error {
	if tail := strings.TrimSpace(stderr); tail != "" {
		return fmt.Errorf("remux: ffmpeg failed: %w: %s", cause, tail)
	}
	return fmt.Errorf("remux: ffmpeg failed: %w", cause)
}

// tailBuffer keeps at most max bytes, discarding the oldest data when it
// overflows, so failure diagnostics retain the end of stderr.
type tailBuffer struct {
	buf []byte
	max int
}

func (b *tailBuffer) Write(p []byte) (int, error) {
	if b.max <= 0 {
		return len(p), nil
	}
	if len(p) >= b.max {
		b.buf = append(b.buf[:0], p[len(p)-b.max:]...)
		return len(p), nil
	}
	if overflow := len(b.buf) + len(p) - b.max; overflow > 0 {
		b.buf = append(b.buf[:0], b.buf[overflow:]...)
	}
	b.buf = append(b.buf, p...)
	return len(p), nil
}

func (b *tailBuffer) String() string {
	return string(b.buf)
}
