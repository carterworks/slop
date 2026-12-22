package search

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"clipsmash/internal/store"
)

// PassageConfig controls passage window construction.
//
// Windows are token-bounded runs of adjacent cues. MaxTokens is the largest
// number of normalized tokens a passage holds; MaxQueryTokens is the longest
// contiguous token span that construction guarantees to retrieve. Successive
// window starts overlap by MaxQueryTokens-1 tokens, so any supported query
// appears whole inside at least one passage regardless of how the cues are
// distributed. MaxGapMS bounds the subtitle-timing gap a window may bridge.
type PassageConfig struct {
	MaxTokens      int
	MaxQueryTokens int
	MaxGapMS       int64
}

// BuildPassages derives overlapping searchable windows from ordered cues.
// Every window starts either at a cue boundary or at a token offset that keeps
// the supported query span covered, and never bridges a temporal gap larger
// than MaxGapMS. A window may begin or end partway through a cue; the encoded
// offset lets verification recover source-coordinate token positions.
func BuildPassages(cues []store.Cue, cfg PassageConfig) []store.Passage {
	if cfg.MaxTokens < 1 {
		cfg.MaxTokens = 60
	}
	if cfg.MaxQueryTokens < 1 {
		cfg.MaxQueryTokens = 30
	}
	if cfg.MaxQueryTokens > cfg.MaxTokens {
		cfg.MaxQueryTokens = cfg.MaxTokens
	}
	if cfg.MaxGapMS < 0 {
		cfg.MaxGapMS = 0
	}

	// Flatten tokens, tracking which cue each token belongs to and the gap
	// from the immediately preceding cue (including empty cues).
	var tokens []string
	var tokenCue []int
	cueStartTok := make([]int, len(cues))
	cueTokCount := make([]int, len(cues))
	gapBefore := make([]int64, len(cues)) // gap entering this cue; 0 for the first
	var prevEnd int64
	havePrev := false
	for i := range cues {
		cueStartTok[i] = len(tokens)
		n := len(strings.Fields(cues[i].Norm))
		cueTokCount[i] = n
		if havePrev {
			gapBefore[i] = cues[i].StartMS - prevEnd
		}
		if n > 0 {
			fields := strings.Fields(cues[i].Norm)
			for k := 0; k < n; k++ {
				tokens = append(tokens, fields[k])
				tokenCue = append(tokenCue, i)
			}
		}
		prevEnd = cues[i].EndMS
		havePrev = true
	}
	if len(tokens) == 0 {
		return nil
	}

	step := cfg.MaxTokens - cfg.MaxQueryTokens + 1
	if step < 1 {
		step = 1
	}
	// Window starts: each cue that carries tokens, plus a global token stride
	// so long cues cannot hide a supported span from every cue-aligned window.
	starts := make([]int, 0, len(cues)+len(tokens)/step+1)
	for i := range cues {
		if cueTokCount[i] > 0 {
			starts = append(starts, cueStartTok[i])
		}
	}
	for s := 0; s < len(tokens); s += step {
		starts = append(starts, s)
	}
	sort.Ints(starts)

	seen := make(map[int]bool, len(starts))
	out := make([]store.Passage, 0, len(starts))
	for _, s := range starts {
		if seen[s] {
			continue
		}
		seen[s] = true
		// Extend up to MaxTokens tokens, stopping at a cue whose gap from
		// the previous cue exceeds the policy.
		e := s
		for e < len(tokens) && e-s < cfg.MaxTokens {
			if e > s {
				ci := tokenCue[e]
				if ci != tokenCue[e-1] && gapBefore[ci] > cfg.MaxGapMS {
					break
				}
			}
			e++
		}
		if e == s {
			continue
		}
		last := e - 1
		startCue, endCue := tokenCue[s], tokenCue[last]

		var window strings.Builder
		for ci := startCue; ci <= endCue; ci++ {
			from := cueStartTok[ci]
			to := from + cueTokCount[ci] // exclusive
			offset := 0
			if ci == startCue {
				if s > from {
					offset = s - from
				}
				from = s
			}
			if ci == endCue && to > e {
				to = e
			}
			writeWindowEntry(&window, cues[ci], to-from, offset)
		}
		out = append(out, store.Passage{
			CueStart: cues[startCue].Ord,
			CueEnd:   cues[endCue].Ord,
			StartMS:  cues[startCue].StartMS,
			EndMS:    cues[endCue].EndMS,
			Norm:     strings.Join(tokens[s:e], " "),
			Window:   window.String(),
		})
	}
	return out
}

func writeWindowEntry(b *strings.Builder, c store.Cue, tokens, offset int) {
	if b.Len() > 0 {
		b.WriteByte(';')
	}
	fmt.Fprintf(b, "%d,%d,%d,%d,%d", c.Ord, c.StartMS, c.EndMS, tokens, offset)
}

// CueSpan is the decoded window entry for one cue inside a passage.
type CueSpan struct {
	Ord     int
	StartMS int64
	EndMS   int64
	Tokens  int
	// TokenOffset is the number of leading tokens of this cue omitted from
	// the window. It is nonzero only for the window's first cue.
	TokenOffset int
}

// ParseWindow decodes a passage window string. Entries written before the
// offset field existed (four columns) decode with a zero offset.
func ParseWindow(window string) ([]CueSpan, error) {
	if window == "" {
		return nil, nil
	}
	parts := strings.Split(window, ";")
	out := make([]CueSpan, 0, len(parts))
	for _, part := range parts {
		fields := strings.Split(part, ",")
		if len(fields) != 4 && len(fields) != 5 {
			return nil, fmt.Errorf("bad window entry %q", part)
		}
		ord, err1 := strconv.Atoi(fields[0])
		start, err2 := strconv.ParseInt(fields[1], 10, 64)
		end, err3 := strconv.ParseInt(fields[2], 10, 64)
		toks, err4 := strconv.Atoi(fields[3])
		offset := 0
		var err5 error
		if len(fields) == 5 {
			offset, err5 = strconv.Atoi(fields[4])
		}
		if err1 != nil || err2 != nil || err3 != nil || err4 != nil || err5 != nil {
			return nil, fmt.Errorf("bad window entry %q", part)
		}
		out = append(out, CueSpan{Ord: ord, StartMS: start, EndMS: end, Tokens: toks, TokenOffset: offset})
	}
	return out, nil
}
