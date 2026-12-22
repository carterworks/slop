package search

import (
	"context"
	"errors"
	"fmt"
	"sort"

	"clipsmash/internal/store"
)

// Config is the search policy.
type Config struct {
	NearSpanTokens int
	MaxGapMS       int64
	MaxCandidates  int
	// MaxQueryTokens is the largest query token count that can be satisfied
	// by the passage construction limit.
	MaxQueryTokens int
}

// Service searches indexed passages.
type Service struct {
	st  *store.Store
	cfg Config
}

// New creates a search service.
func New(st *store.Store, cfg Config) *Service {
	if cfg.NearSpanTokens < 1 {
		cfg.NearSpanTokens = 30
	}
	if cfg.MaxCandidates < 1 {
		cfg.MaxCandidates = 5000
	}
	if cfg.MaxQueryTokens < 1 {
		cfg.MaxQueryTokens = 60
	}
	return &Service{st: st, cfg: cfg}
}

// ErrQueryTooLong indicates a query whose token span exceeds the supported
// query budget; it is rejected explicitly rather than silently missed.
var ErrQueryTooLong = errors.New("query span exceeds the supported limit")

// Result is one search hit with display context.
type Result struct {
	FileID   int64
	File     *store.File
	Source   *store.SubtitleSource
	StartMS  int64
	EndMS    int64
	CueStart int
	CueEnd   int
	Matched  []store.Cue
	Before   []store.Cue
	After    []store.Cue
	Score    float64
}

type hit struct {
	key      HitKey
	sourceID int64
	fileID   int64
	match    *Match
	score    float64
}

// Search parses the query, retrieves FTS candidates, verifies matches in Go,
// deduplicates overlapping passages, ranks, and returns one page of results.
func (s *Service) Search(ctx context.Context, raw string, limit, offset int) ([]Result, error) {
	q, err := ParseQuery(raw)
	if err != nil {
		return nil, err
	}
	if q.TokenCount() > s.cfg.MaxQueryTokens {
		return nil, fmt.Errorf("%w: %d tokens > %d", ErrQueryTooLong, q.TokenCount(), s.cfg.MaxQueryTokens)
	}
	candidates, err := s.st.SearchCandidates(ctx, q.BuildFTS(), s.cfg.MaxCandidates)
	if err != nil {
		return nil, err
	}
	if len(candidates) == 0 {
		return nil, nil
	}

	matchCfg := MatchConfig{
		NearSpanTokens: s.cfg.NearSpanTokens,
		MaxSpanTokens:  s.cfg.MaxQueryTokens,
		MaxGapMS:       s.cfg.MaxGapMS,
	}
	hits := make(map[HitKey]*hit)
	for _, c := range candidates {
		matches, err := MatchPassage(c.Passage, q, matchCfg)
		if err != nil {
			return nil, err
		}
		for _, m := range matches {
			key := MakeHitKey(c.SourceID, m)
			if existing, found := hits[key]; found {
				if c.Score < existing.score {
					existing.score = c.Score
				}
				continue
			}
			hits[key] = &hit{key: key, sourceID: c.SourceID, fileID: c.FileID, match: m, score: c.Score}
		}
	}
	if len(hits) == 0 {
		return nil, nil
	}
	ordered := make([]*hit, 0, len(hits))
	for _, h := range hits {
		ordered = append(ordered, h)
	}
	// Canonical source-coordinate overlap policy. Before this collapse no
	// irreversible suppression has happened (MatchPassage returns every
	// distinct verified candidate), so this single pass is globally complete.
	// Hits are sorted per source in source-token order; a later hit overlaps
	// some kept hit exactly when its start lies within the maximum end seen
	// so far, so one running maximum collapses each overlapping cluster,
	// keeping the earliest and then tightest span, while disjoint occurrences
	// survive. Matching happens before ranking/pagination.
	sort.SliceStable(ordered, func(i, j int) bool {
		a, b := ordered[i], ordered[j]
		if a.sourceID != b.sourceID {
			return a.sourceID < b.sourceID
		}
		if a.match.StartCue != b.match.StartCue {
			return a.match.StartCue < b.match.StartCue
		}
		if a.match.StartTokenInCue != b.match.StartTokenInCue {
			return a.match.StartTokenInCue < b.match.StartTokenInCue
		}
		if a.match.EndCue != b.match.EndCue {
			return a.match.EndCue < b.match.EndCue
		}
		return a.match.EndTokenInCue < b.match.EndTokenInCue
	})
	kept := ordered[:0]
	// maxEndCue == -1 means nothing has been kept yet. Because hits are
	// sorted per source by start, a hit overlaps a kept interval exactly
	// when its start position precedes the furthest kept end, so one
	// running maximum collapses every overlapping cluster. The maximum is
	// reset at each source boundary.
	maxEndCue, maxEndTok := -1, -1
	lastSource := int64(-1)
	activeSource := false
	for _, h := range ordered {
		overlap := activeSource && h.sourceID == lastSource &&
			sourcePosBefore(h.match.StartCue, h.match.StartTokenInCue, maxEndCue, maxEndTok)
		if overlap {
			continue
		}
		kept = append(kept, h)
		activeSource = true
		if h.sourceID != lastSource || maxEndCue < 0 ||
			sourcePosBefore(maxEndCue, maxEndTok, h.match.EndCue, h.match.EndTokenInCue) {
			maxEndCue, maxEndTok = h.match.EndCue, h.match.EndTokenInCue
		}
		lastSource = h.sourceID
	}
	ordered = kept

	sort.SliceStable(ordered, func(i, j int) bool {
		a, b := ordered[i], ordered[j]
		if a.score != b.score {
			return a.score < b.score
		}
		if a.fileID != b.fileID {
			return a.fileID < b.fileID
		}
		if a.match.StartCue != b.match.StartCue {
			return a.match.StartCue < b.match.StartCue
		}
		return a.match.StartTokenInCue < b.match.StartTokenInCue
	})

	if offset > 0 {
		if offset >= len(ordered) {
			return nil, nil
		}
		ordered = ordered[offset:]
	}
	if limit > 0 && len(ordered) > limit {
		ordered = ordered[:limit]
	}

	files := map[int64]*store.File{}
	sources := map[int64]*store.SubtitleSource{}
	var out []Result
	for _, h := range ordered {
		file, ok := files[h.fileID]
		if !ok {
			file, err = s.st.GetFile(ctx, h.fileID)
			if err != nil {
				if errors.Is(err, store.ErrNotFound) {
					continue
				}
				return nil, err
			}
			files[h.fileID] = file
		}
		src, ok := sources[h.sourceID]
		if !ok {
			src, err = s.st.GetSubtitleSource(ctx, h.sourceID)
			if err != nil {
				if errors.Is(err, store.ErrNotFound) {
					continue
				}
				return nil, err
			}
			sources[h.sourceID] = src
		}
		cues, err := s.st.CuesInRange(ctx, h.sourceID, h.match.StartCue-1, h.match.EndCue+1)
		if err != nil {
			return nil, err
		}
		res := Result{
			FileID:   h.fileID,
			File:     file,
			Source:   src,
			StartMS:  h.match.StartMS,
			EndMS:    h.match.EndMS,
			CueStart: h.match.StartCue,
			CueEnd:   h.match.EndCue,
			Score:    h.score,
		}
		for _, c := range cues {
			switch {
			case c.Ord < h.match.StartCue:
				res.Before = append(res.Before, c)
			case c.Ord > h.match.EndCue:
				res.After = append(res.After, c)
			default:
				res.Matched = append(res.Matched, c)
			}
		}
		if len(res.Matched) == 0 {
			continue
		}
		out = append(out, res)
	}
	return out, nil
}
