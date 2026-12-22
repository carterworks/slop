package search

import (
	"fmt"
	"sort"
	"strings"

	"clipsmash/internal/store"
)

// MatchConfig is the temporal/token policy for match verification.
//
// NearSpanTokens bounds the token span of unquoted (terms-only) near matches.
// MaxSpanTokens bounds the span of queries that contain an exact phrase; those
// are not "nearby words" and may legitimately be longer than the near span.
type MatchConfig struct {
	NearSpanTokens int
	MaxSpanTokens  int
	MaxGapMS       int64
}

// Match is a verified occurrence of a query inside one passage.
type Match struct {
	StartCue        int // source cue ord
	EndCue          int
	StartCueIdx     int // index into the passage window
	EndCueIdx       int
	StartTokenInCue int
	EndTokenInCue   int
	StartMS         int64
	EndMS           int64
	TokenSpan       int
}

type instance struct {
	start, end int // inclusive token positions
}

type elementOccurrences struct {
	instances []instance
	minEnd    []int // suffix minimum of instance ends
	minEndIdx []int // instance index achieving minEnd
}

// completion returns the instance with the earliest end among those starting at
// or after s, along with its index.
func (e *elementOccurrences) completion(s int) (idx, end int, ok bool) {
	i := sort.Search(len(e.instances), func(i int) bool { return e.instances[i].start >= s })
	if i == len(e.instances) {
		return 0, 0, false
	}
	return e.minEndIdx[i], e.minEnd[i], true
}

// MatchPassage verifies a query against a passage using normalized tokens and
// returns every distinct verified occurrence in source coordinates. FTS is
// only a candidate retriever; the proximity span, phrase order, and
// temporal-gap policy are enforced here. Overlapping candidates are *not*
// collapsed here: the source-global earliest-then-tightest canonicalization in
// service.go performs that decision, and a passage-local collapse could
// discard an occurrence the global pass needs.
func MatchPassage(p store.Passage, q Query, cfg MatchConfig) ([]*Match, error) {
	spans, err := ParseWindow(p.Window)
	if err != nil {
		return nil, err
	}
	tokens := strings.Fields(p.Norm)
	total := 0
	for _, sp := range spans {
		total += sp.Tokens
	}
	if total != len(tokens) {
		return nil, fmt.Errorf("passage %d: window token count %d != norm token count %d", p.ID, total, len(tokens))
	}
	if len(tokens) == 0 || len(spans) == 0 {
		return nil, nil
	}

	cueOfToken := make([]int, len(tokens))
	cuePrefix := make([]int, len(spans)+1)
	idx := 0
	for ci, sp := range spans {
		cuePrefix[ci] = idx
		for k := 0; k < sp.Tokens; k++ {
			cueOfToken[idx] = ci
			idx++
		}
	}
	cuePrefix[len(spans)] = idx

	occurrences := make([]*elementOccurrences, len(q.Elements))
	for ei, el := range q.Elements {
		occ, err := findInstances(tokens, el)
		if err != nil {
			return nil, err
		}
		if len(occ.instances) == 0 {
			return nil, nil
		}
		occurrences[ei] = occ
	}

	limit := cfg.NearSpanTokens
	if q.HasPhrase() {
		// Exact phrases are not "nearby words": use the explicit phrase
		// budget rather than the unquoted proximity limit.
		limit = cfg.MaxSpanTokens
	}

	type candidate struct{ start, end, span int }
	var candidates []candidate
	for s := 0; s < len(tokens); s++ {
		worst, anchor := -1, len(tokens)
		missing := false
		for _, occ := range occurrences {
			oi, end, ok := occ.completion(s)
			if !ok {
				missing = true
				break
			}
			if end > worst {
				worst = end
			}
			if occ.instances[oi].start < anchor {
				anchor = occ.instances[oi].start
			}
		}
		if missing {
			break
		}
		if anchor < s {
			anchor = s
		}
		span := worst - anchor + 1
		if limit > 0 && span > limit {
			continue
		}
		candidates = append(candidates, candidate{start: anchor, end: worst, span: span})
	}
	if len(candidates) == 0 {
		return nil, nil
	}
	// Retain every distinct verified candidate here. The irreversible
	// overlap decision belongs to the source-global canonicalization in
	// service.go: a passage-local greedy collapse would discard a candidate
	// that the global earliest-then-tightest policy needs to keep, and a
	// later window cannot recreate an occurrence another window already
	// suppressed locally. Local collapse is therefore only a dedupe of
	// identical spans; disjoint occurrences all survive to the global pass.
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].start != candidates[j].start {
			return candidates[i].start < candidates[j].start
		}
		return candidates[i].span < candidates[j].span
	})

	var out []*Match
	var prev *candidate
	for i := range candidates {
		cand := &candidates[i]
		if prev != nil && prev.start == cand.start && prev.end == cand.end {
			continue
		}
		startCueIdx := cueOfToken[cand.start]
		endCueIdx := cueOfToken[cand.end]
		if !gapOK(spans, startCueIdx, endCueIdx, cfg.MaxGapMS) {
			continue
		}
		prev = cand
		out = append(out, &Match{
			StartCue:        spans[startCueIdx].Ord,
			EndCue:          spans[endCueIdx].Ord,
			StartCueIdx:     startCueIdx,
			EndCueIdx:       endCueIdx,
			StartTokenInCue: cand.start - cuePrefix[startCueIdx] + spans[startCueIdx].TokenOffset,
			// Both ends must be translated into source coordinates: the
			// window's first cue may be truncated at the front, and a match
			// wholly inside that cue has a nonzero offset on each end. Omitting
			// the offset from the end gave the same occurrence different keys
			// depending on which window found it (TokenOffset is zero for every
			// cue except the first, so adding it is a no-op elsewhere).
			EndTokenInCue: cand.end - cuePrefix[endCueIdx] + spans[endCueIdx].TokenOffset,
			StartMS:       spans[startCueIdx].StartMS,
			EndMS:         spans[endCueIdx].EndMS,
			TokenSpan:     cand.span,
		})
	}
	return out, nil
}

func gapOK(spans []CueSpan, startCueIdx, endCueIdx int, maxGapMS int64) bool {
	for i := startCueIdx; i < endCueIdx; i++ {
		if spans[i+1].StartMS-spans[i].EndMS > maxGapMS {
			return false
		}
	}
	return true
}

func findInstances(tokens []string, el Element) (*elementOccurrences, error) {
	occ := &elementOccurrences{}
	switch el.Kind {
	case ElementTerm:
		if len(el.Tokens) != 1 {
			return nil, fmt.Errorf("term element has %d tokens", len(el.Tokens))
		}
		for i, t := range tokens {
			if t == el.Tokens[0] {
				occ.instances = append(occ.instances, instance{i, i})
			}
		}
	case ElementPhrase:
		if len(el.Tokens) == 0 {
			return nil, fmt.Errorf("empty phrase element")
		}
		for i := 0; i+len(el.Tokens) <= len(tokens); i++ {
			match := true
			for k, t := range el.Tokens {
				if tokens[i+k] != t {
					match = false
					break
				}
			}
			if match {
				occ.instances = append(occ.instances, instance{i, i + len(el.Tokens) - 1})
			}
		}
	default:
		return nil, fmt.Errorf("unknown element kind %d", el.Kind)
	}
	sort.Slice(occ.instances, func(i, j int) bool { return occ.instances[i].start < occ.instances[j].start })
	occ.minEnd = make([]int, len(occ.instances))
	occ.minEndIdx = make([]int, len(occ.instances))
	best := 1 << 30
	bestIdx := -1
	for i := len(occ.instances) - 1; i >= 0; i-- {
		if occ.instances[i].end < best {
			best = occ.instances[i].end
			bestIdx = i
		}
		occ.minEnd[i] = best
		occ.minEndIdx[i] = bestIdx
	}
	return occ, nil
}

// HitKey identifies a verified occurrence in source coordinates; overlapping
// passage windows map the same occurrence to the same key.
type HitKey struct {
	SourceID int64
	StartCue int
	StartTok int
	EndCue   int
	EndTok   int
}

// MakeHitKey derives the source-coordinate key for a match.
func MakeHitKey(sourceID int64, m *Match) HitKey {
	return HitKey{SourceID: sourceID, StartCue: m.StartCue, StartTok: m.StartTokenInCue, EndCue: m.EndCue, EndTok: m.EndTokenInCue}
}

// sourcePosBefore reports whether position (cueA, tokA) precedes or equals
// (cueB, tokB) in source token order. Cue ords are dense and ordered per
// source, so lexicographic (cue, token) is a total order consistent with the
// flattened token stream.
func sourcePosBefore(cueA, tokA, cueB, tokB int) bool {
	if cueA != cueB {
		return cueA < cueB
	}
	return tokA <= tokB
}

// matchesOverlap reports whether two verified occurrences share a source
// token. Occurrences are inclusive token intervals, so an interval sharing an
// endpoint with another overlaps it.
func matchesOverlap(a, b *Match) bool {
	return sourcePosBefore(a.StartCue, a.StartTokenInCue, b.EndCue, b.EndTokenInCue) &&
		sourcePosBefore(b.StartCue, b.StartTokenInCue, a.EndCue, a.EndTokenInCue)
}
