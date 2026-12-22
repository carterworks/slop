package search

import (
	"context"
	"strings"
	"testing"
)

// TestMidCueWindowOffsetsDoNotDuplicateOccurrence is the F1 regression: a match
// wholly inside a window's truncated first cue must derive the same
// source-coordinate key from every window that finds it. Before the offset was
// applied to the end token, the cue-aligned and strided windows produced
// different end coordinates and the same occurrence was returned twice.
func TestMidCueWindowOffsetsDoNotDuplicateOccurrence(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/a.mkv", "A", []cueSpec{
		{0, 1000, strings.Repeat("x ", 40) + "needle"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())

	results, err := svc.Search(context.Background(), "needle", 100, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		t.Fatalf("one source occurrence returned %d times, want 1", len(results))
	}
	if results[0].StartMS != 0 || results[0].EndMS != 1000 {
		t.Fatalf("hit coordinates = %d..%d, want 0..1000", results[0].StartMS, results[0].EndMS)
	}
	// Pagination must not surface the same occurrence again.
	page2, err := svc.Search(context.Background(), "needle", 100, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(page2) != 0 {
		t.Fatalf("second page returned %d duplicate(s)", len(page2))
	}
}

// TestMidCuePhraseAndNearMatchesInsideTruncatedCue covers F1 for exact phrases
// and unquoted near matches that begin mid-cue.
func TestMidCuePhraseAndNearMatchesInsideTruncatedCue(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/a.mkv", "A", []cueSpec{
		{0, 1000, strings.Repeat("x ", 35) + "alpha beta gamma"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())

	for _, q := range []string{`"alpha beta"`, "alpha gamma"} {
		results, err := svc.Search(context.Background(), q, 100, 0)
		if err != nil {
			t.Fatal(err)
		}
		if len(results) != 1 {
			t.Fatalf("query %q returned %d results, want 1", q, len(results))
		}
	}
}

// TestCrossWindowOverlapCollapsesButDisjointSurvives is the F2 regression.
// Overlapping spans of the same occurrence found by different windows collapse
// to one result, while genuinely disjoint occurrences are retained.
func TestCrossWindowOverlapCollapsesButDisjointSurvives(t *testing.T) {
	st := testStore(t)
	// An earlier wider span (cue 0 alpha .. cue 1 beta) and a strictly tighter
	// span (cue 1 alpha beta) overlap at the same beta; only one should remain.
	indexFixture(t, st, "/media/overlap.mkv", "Overlap", []cueSpec{
		{0, 1000, "alpha"},
		{1000, 2000, "alpha beta"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})

	svc := New(st, defaultCfg())
	results, err := svc.Search(context.Background(), "alpha beta", 100, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		t.Fatalf("overlapping occurrences returned %d times, want 1", len(results))
	}

	// Two disjoint occurrences in adjacent cues remain distinct.
	st2 := testStore(t)
	indexFixture(t, st2, "/media/disjoint.mkv", "Disjoint", []cueSpec{
		{0, 1000, "alpha beta"},
		{1000, 2000, "x alpha beta"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc2 := New(st2, defaultCfg())
	results, err = svc2.Search(context.Background(), "alpha beta", 100, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 2 {
		t.Fatalf("disjoint occurrences returned %d, want 2", len(results))
	}
	starts := map[int64]bool{}
	for _, r := range results {
		starts[r.StartMS] = true
	}
	if !starts[0] || !starts[1000] {
		t.Fatalf("disjoint results = %+v, want starts at 0 and 1000", results)
	}
}

// TestSourceGlobalOverlapRetainsDisjointOccurrencesAcrossPassageSizes is the
// G1 regression. Sixty-four source tokens hold 32 disjoint two-token
// occurrences; the earliest-then-tightest canonical pairs are source tokens
// [0,1], [2,3], …, [62,63]. Before the source-global collapse became the
// single irreversible overlap decision, each passage window collapsed its own
// candidates greedily, and a stride-aligned window locally suppressed a
// disjoint occurrence the global pass needed — deleting one occurrence from
// the result set purely by changing the passage budget.
func TestSourceGlobalOverlapRetainsDisjointOccurrencesAcrossPassageSizes(t *testing.T) {
	for _, query := range []string{`"alpha alpha"`, "alpha beta"} {
		text := strings.Repeat("alpha ", 64)
		if query == "alpha beta" {
			text = strings.Repeat("alpha beta ", 32)
		}
		for _, budget := range []int{64, 60} {
			st := testStore(t)
			indexFixture(t, st, "/media/a.mkv", "A", []cueSpec{{0, 10000, text}},
				PassageConfig{MaxTokens: budget, MaxQueryTokens: 30, MaxGapMS: 3000})
			results, err := New(st, defaultCfg()).Search(context.Background(), query, 100, 0)
			if err != nil {
				t.Fatal(err)
			}
			if len(results) != 32 {
				t.Errorf("query %s passage budget %d: got %d disjoint occurrences, want 32", query, budget, len(results))
			}
		}
	}
}
