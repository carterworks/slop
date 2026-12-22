package subtitle

import (
	"io"
	"strings"
)

// ParseSRT parses SubRip (.srt) content into cues. Malformed blocks are
// skipped, and an error is returned only when no valid cue was found.
func ParseSRT(r io.Reader) ([]Cue, error) {
	data, err := readAll(r)
	if err != nil {
		return nil, err
	}
	var cues []Cue
	for _, block := range srtBlocks(splitLines(data)) {
		if cue, ok := parseSRTBlock(block, len(cues)); ok {
			cues = append(cues, cue)
		}
	}
	if len(cues) == 0 {
		return nil, noCuesError("srt")
	}
	return cues, nil
}

// srtBlocks groups lines into cue blocks. Blank lines separate blocks. While a
// block already contains a timestamp, a new timestamp-looking line starts a
// new block even without a blank separator, so a malformed timestamp ends the
// current block instead of being folded into the preceding cue's text.
func srtBlocks(lines []string) [][]string {
	var blocks [][]string
	var cur []string
	haveTimestamp := false
	flush := func() {
		if len(cur) > 0 {
			blocks = append(blocks, cur)
		}
		cur = nil
		haveTimestamp = false
	}
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			flush()
			continue
		}
		if haveTimestamp && strings.Contains(line, "-->") {
			flush()
		}
		cur = append(cur, line)
		if strings.Contains(line, "-->") {
			haveTimestamp = true
		}
	}
	flush()
	return blocks
}

// parseSRTBlock parses one block. Any lines before the first timestamp line
// (an optional numeric index, or stray junk tolerated by block separation) are
// ignored.
func parseSRTBlock(lines []string, ord int) (Cue, bool) {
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
	text := cleanLines(lines[ts+1:], stripSRTFormatting)
	if text == "" {
		return Cue{}, false
	}
	return Cue{Ord: ord, StartMS: start, EndMS: clampEnd(start, end), Text: text}, true
}
