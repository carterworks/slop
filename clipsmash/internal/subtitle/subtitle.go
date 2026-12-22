// Package subtitle parses SRT, ASS/SSA, and WebVTT subtitle files into timed
// cues and provides the canonical token normalization used for search.
package subtitle

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"strings"
)

// Cue is one parsed subtitle cue with timestamps in milliseconds relative to
// the media timeline.
type Cue struct {
	Ord     int
	StartMS int64
	EndMS   int64
	Text    string // display text, lines joined with "\n", tags stripped
}

// errNoCues is wrapped in the error returned when a subtitle input contains no
// valid cues at all.
var errNoCues = errors.New("no valid cues")

// Parse parses a subtitle document in the named format. Recognized formats are
// srt, subrip, ass, ssa, vtt, and webvtt; matching is case-insensitive. An
// unknown format is an error.
func Parse(format string, r io.Reader) ([]Cue, error) {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "srt", "subrip":
		return ParseSRT(r)
	case "ass", "ssa":
		return ParseASS(r)
	case "vtt", "webvtt":
		return ParseVTT(r)
	default:
		return nil, fmt.Errorf("subtitle: unknown format %q", format)
	}
}

// noCuesError reports that parsing completed without finding a usable cue.
func noCuesError(format string) error {
	return fmt.Errorf("subtitle: parse %s: %w", format, errNoCues)
}

// readAll reads the whole input and removes a leading UTF-8 BOM.
func readAll(r io.Reader) ([]byte, error) {
	data, err := io.ReadAll(r)
	if err != nil {
		return nil, fmt.Errorf("subtitle: read input: %w", err)
	}
	return bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF}), nil
}

// splitLines splits on LF, CRLF, and lone CR line endings.
func splitLines(data []byte) []string {
	s := string(data)
	if strings.ContainsRune(s, '\r') {
		s = strings.ReplaceAll(s, "\r\n", "\n")
		s = strings.ReplaceAll(s, "\r", "\n")
	}
	return strings.Split(s, "\n")
}

// stripBraces removes ASS override blocks such as {\an8}. An unclosed brace is
// left intact so ordinary text is not swallowed.
func stripBraces(s string) string {
	for {
		open := strings.IndexByte(s, '{')
		if open < 0 {
			return s
		}
		rel := strings.IndexByte(s[open+1:], '}')
		if rel < 0 {
			return s
		}
		close := open + 1 + rel
		s = s[:open] + s[close+1:]
	}
}

// stripAngleTags removes HTML-like tags such as <i>, </i>, and <font ...>.
func stripAngleTags(s string) string {
	for {
		open := strings.IndexByte(s, '<')
		if open < 0 {
			return s
		}
		rel := strings.IndexByte(s[open+1:], '>')
		if rel < 0 {
			return s
		}
		close := open + 1 + rel
		s = s[:open] + s[close+1:]
	}
}

// stripSRTFormatting removes ASS override blocks and HTML-like tags.
func stripSRTFormatting(s string) string {
	return stripAngleTags(stripBraces(s))
}

// cleanLines strips formatting from each line, trims whitespace, drops lines
// that become empty, and joins the rest with "\n".
func cleanLines(lines []string, strip func(string) string) string {
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(strip(line))
		if line != "" {
			out = append(out, line)
		}
	}
	return strings.Join(out, "\n")
}

// parseDigits parses a non-empty run of ASCII digits. The length is bounded so
// that arithmetic on the result cannot overflow int64.
func parseDigits(s string) (int64, bool) {
	if len(s) == 0 || len(s) > 9 {
		return 0, false
	}
	var n int64
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c < '0' || c > '9' {
			return 0, false
		}
		n = n*10 + int64(c-'0')
	}
	return n, true
}

// parseClockMS parses "[[HH:]MM:]SS[.,]mmm" into milliseconds. One to three
// fractional digits are accepted and scaled to milliseconds.
func parseClockMS(s string) (int64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	var ms int64
	if i := strings.LastIndexAny(s, ".,"); i >= 0 {
		digits := s[i+1:]
		n, ok := parseDigits(digits)
		if !ok || len(digits) > 3 {
			return 0, false
		}
		switch len(digits) {
		case 1:
			n *= 100
		case 2:
			n *= 10
		}
		ms = n
		s = s[:i]
	}
	parts := strings.Split(s, ":")
	if len(parts) != 2 && len(parts) != 3 {
		return 0, false
	}
	var hours int64
	if len(parts) == 3 {
		var ok bool
		if hours, ok = parseDigits(parts[0]); !ok {
			return 0, false
		}
		parts = parts[1:]
	}
	minutes, ok := parseDigits(parts[0])
	if !ok {
		return 0, false
	}
	seconds, ok := parseDigits(parts[1])
	if !ok {
		return 0, false
	}
	return (hours*3600+minutes*60+seconds)*1000 + ms, true
}

// parseClockRange parses "start --> end [settings]" with clock timestamps.
// Anything after the end timestamp (WebVTT cue settings) is ignored.
func parseClockRange(line string) (start, end int64, ok bool) {
	left, right, found := strings.Cut(line, "-->")
	if !found {
		return 0, 0, false
	}
	if start, ok = parseClockMS(left); !ok {
		return 0, 0, false
	}
	right = strings.TrimSpace(right)
	if i := strings.IndexAny(right, " \t"); i >= 0 {
		right = right[:i]
	}
	if end, ok = parseClockMS(right); !ok {
		return 0, 0, false
	}
	return start, end, true
}

// parseASSTime parses "H:MM:SS.cc" (centiseconds, hour may be 1-2 digits) into
// milliseconds.
func parseASSTime(s string) (int64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	var ms int64
	if i := strings.LastIndexByte(s, '.'); i >= 0 {
		digits := s[i+1:]
		n, ok := parseDigits(digits)
		if !ok || len(digits) > 2 {
			return 0, false
		}
		if len(digits) == 1 {
			n *= 10
		}
		ms = n * 10
		s = s[:i]
	}
	parts := strings.Split(s, ":")
	if len(parts) != 3 {
		return 0, false
	}
	hours, ok := parseDigits(parts[0])
	if !ok {
		return 0, false
	}
	minutes, ok := parseDigits(parts[1])
	if !ok {
		return 0, false
	}
	seconds, ok := parseDigits(parts[2])
	if !ok {
		return 0, false
	}
	return (hours*3600+minutes*60+seconds)*1000 + ms, true
}

// clampEnd enforces non-decreasing cue ranges.
func clampEnd(start, end int64) int64 {
	if end < start {
		return start
	}
	return end
}
