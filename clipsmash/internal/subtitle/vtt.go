package subtitle

import (
	"io"
	"strings"
)

// ParseVTT parses WebVTT (.vtt) content into cues. NOTE, STYLE, and REGION
// blocks are skipped, and an error is returned only when no valid cue was
// found.
func ParseVTT(r io.Reader) ([]Cue, error) {
	data, err := readAll(r)
	if err != nil {
		return nil, err
	}
	var cues []Cue
	for _, block := range vttBlocks(splitLines(data)) {
		if cue, ok := parseVTTBlock(block, len(cues)); ok {
			cues = append(cues, cue)
		}
	}
	if len(cues) == 0 {
		return nil, noCuesError("vtt")
	}
	return cues, nil
}

// vttBlocks groups lines into blocks separated by blank lines.
func vttBlocks(lines []string) [][]string {
	var blocks [][]string
	var cur []string
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			if len(cur) > 0 {
				blocks = append(blocks, cur)
			}
			cur = nil
			continue
		}
		cur = append(cur, line)
	}
	if len(cur) > 0 {
		blocks = append(blocks, cur)
	}
	return blocks
}

// parseVTTBlock parses one block. Lines before the first timestamp line (the
// WEBVTT header, metadata such as X-TIMESTAMP-MAP, or an optional cue
// identifier) are ignored.
func parseVTTBlock(lines []string, ord int) (Cue, bool) {
	if isVTTNonCueBlock(lines[0]) {
		return Cue{}, false
	}
	ts := -1
	for i, line := range lines {
		if strings.Contains(line, "-->") {
			ts = i
			break
		}
	}
	if ts < 0 {
		return Cue{}, false
	}
	start, end, ok := parseClockRange(lines[ts])
	if !ok {
		return Cue{}, false
	}
	text := cleanLines(lines[ts+1:], stripAngleTags)
	if text == "" {
		return Cue{}, false
	}
	return Cue{Ord: ord, StartMS: start, EndMS: clampEnd(start, end), Text: text}, true
}

// isVTTNonCueBlock reports whether a block's first line starts a NOTE, STYLE,
// or REGION block.
func isVTTNonCueBlock(line string) bool {
	line = strings.TrimSpace(line)
	for _, word := range []string{"NOTE", "STYLE", "REGION"} {
		if line == word ||
			strings.HasPrefix(line, word+" ") ||
			strings.HasPrefix(line, word+"\t") {
			return true
		}
	}
	return false
}
