// Package probe wraps FFprobe for media inspection.
package probe

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
)

// Stream is one inspected stream.
type Stream struct {
	Index             int
	CodecType         string
	CodecName         string
	Language          string
	Title             string
	IsDefault         bool
	IsForced          bool
	IsCommentary      bool
	IsHearingImpaired bool
	Channels          int
	Width             int
	Height            int
}

// Result is the outcome of probing one media file.
type Result struct {
	FormatName string
	DurationMS int64
	SizeBytes  int64
	Streams    []Stream
}

// Probe runs ffprobe on path. The caller owns cancellation and deadlines.
func Probe(ctx context.Context, ffprobePath, path string) (*Result, error) {
	if ffprobePath == "" {
		ffprobePath = "ffprobe"
	}
	cmd := exec.CommandContext(ctx, ffprobePath,
		"-v", "error",
		"-print_format", "json",
		"-show_format",
		"-show_streams",
		"-i", path,
	)
	var stdout, stderr strings.Builder
	cmd.Stdout = &limitedWriter{w: &stdout, remaining: 16 << 20}
	cmd.Stderr = &limitedWriter{w: &stderr, remaining: 16 << 10}
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("ffprobe %s: %s", path, truncate(msg, 1500))
	}
	var raw struct {
		Streams []struct {
			Index       int    `json:"index"`
			CodecName   string `json:"codec_name"`
			CodecType   string `json:"codec_type"`
			Width       int    `json:"width"`
			Height      int    `json:"height"`
			Channels    int    `json:"channels"`
			Disposition struct {
				Default         int `json:"default"`
				Forced          int `json:"forced"`
				Comment         int `json:"comment"`
				HearingImpaired int `json:"hearing_impaired"`
			} `json:"disposition"`
			Tags map[string]string `json:"tags"`
		} `json:"streams"`
		Format struct {
			FormatName string `json:"format_name"`
			Duration   string `json:"duration"`
			Size       string `json:"size"`
		} `json:"format"`
	}
	if err := json.Unmarshal([]byte(stdout.String()), &raw); err != nil {
		return nil, fmt.Errorf("parse ffprobe output for %s: %w", path, err)
	}
	res := &Result{FormatName: raw.Format.FormatName}
	res.DurationMS = secondsToMS(raw.Format.Duration)
	if n, err := strconv.ParseInt(raw.Format.Size, 10, 64); err == nil {
		res.SizeBytes = n
	}
	for _, s := range raw.Streams {
		st := Stream{
			Index:             s.Index,
			CodecType:         s.CodecType,
			CodecName:         s.CodecName,
			Title:             s.Tags["title"],
			Language:          strings.ToLower(strings.TrimSpace(s.Tags["language"])),
			IsDefault:         s.Disposition.Default != 0,
			IsForced:          s.Disposition.Forced != 0,
			IsCommentary:      s.Disposition.Comment != 0,
			IsHearingImpaired: s.Disposition.HearingImpaired != 0,
			Channels:          s.Channels,
			Width:             s.Width,
			Height:            s.Height,
		}
		res.Streams = append(res.Streams, st)
	}
	return res, nil
}

func secondsToMS(s string) int64 {
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || f <= 0 {
		return 0
	}
	return int64(f*1000 + 0.5)
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}

// limitedWriter bounds captured subprocess output.
type limitedWriter struct {
	w         *strings.Builder
	remaining int
}

func (l *limitedWriter) Write(p []byte) (int, error) {
	n := len(p)
	if n > l.remaining {
		p = p[:l.remaining]
	}
	if len(p) > 0 {
		l.w.Write(p)
		l.remaining -= len(p)
	}
	return n, nil
}
