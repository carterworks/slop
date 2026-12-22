package search

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"clipsmash/internal/store"
	"clipsmash/internal/subtitle"
)

type cueSpec struct {
	start, end int64
	text       string
}

func testStore(t *testing.T) *store.Store {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func indexFixture(t *testing.T, st *store.Store, path, title string, cues []cueSpec, cfg PassageConfig) (int64, int64) {
	t.Helper()
	ctx := context.Background()
	res, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: "/media", Kind: "movie", RelPath: title + "/" + title + ".mkv", Path: path,
		Size: 10, MtimeNS: 1, Title: title, Year: 2020, ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	src, err := st.UpsertSubtitleSource(ctx, store.SubtitleSource{
		FileID: res.ID, Identity: "sidecar:subs.srt", Kind: "sidecar",
		Path: filepath.Join(filepath.Dir(path), "subs.srt"), Format: "srt", Language: "en", Candidate: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetSelection(ctx, res.ID, &src, "auto", "test"); err != nil {
		t.Fatal(err)
	}
	stCues := make([]store.Cue, 0, len(cues))
	for i, c := range cues {
		stCues = append(stCues, store.Cue{Ord: i, StartMS: c.start, EndMS: c.end, Text: c.text, Norm: subtitle.NormalizeText(c.text)})
	}
	passages := BuildPassages(stCues, cfg)
	if err := st.ReplaceSourceIndex(ctx, src, stCues, passages); err != nil {
		t.Fatal(err)
	}
	return res.ID, src
}

func defaultCfg() Config {
	return Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 60}
}

func TestCrossCuePhrase(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{1203000, 1205000, "I have a bad"},
		{1205000, 1208000, "feeling about this."},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})

	svc := New(st, defaultCfg())
	results, err := svc.Search(context.Background(), `"bad feeling"`, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		t.Fatalf("results = %d, want 1", len(results))
	}
	res := results[0]
	if res.StartMS != 1203000 {
		t.Fatalf("start = %d, want 1203000", res.StartMS)
	}
	if res.CueStart != 0 || res.CueEnd != 1 {
		t.Fatalf("cue range = [%d,%d], want [0,1]", res.CueStart, res.CueEnd)
	}
	if len(res.Matched) != 2 {
		t.Fatalf("matched cues = %d, want 2", len(res.Matched))
	}

	// Unquoted nearby words match the same place.
	results, err = svc.Search(context.Background(), "bad feeling", 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 || results[0].StartMS != 1203000 {
		t.Fatalf("nearby search: %+v", results)
	}
}

func TestPhraseOrderIsExact(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{1000, 2000, "the quick brown fox jumps over the lazy dog"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())

	if results, _ := svc.Search(context.Background(), `"lazy quick"`, 10, 0); len(results) != 0 {
		t.Fatalf("reversed phrase matched: %+v", results)
	}
	if results, _ := svc.Search(context.Background(), `"quick brown"`, 10, 0); len(results) != 1 {
		t.Fatalf("ordered phrase did not match: %+v", results)
	}
	// Unquoted words match in any order.
	if results, _ := svc.Search(context.Background(), "lazy quick", 10, 0); len(results) != 1 {
		t.Fatalf("nearby any-order did not match: %+v", results)
	}
}

func TestNearSpanLimit(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{1000, 2000, "alpha beta gamma delta epsilon zeta"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})

	tight := New(st, Config{NearSpanTokens: 3, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 60})
	if results, _ := tight.Search(context.Background(), "alpha zeta", 10, 0); len(results) != 0 {
		t.Fatalf("span-limited search matched: %+v", results)
	}
	wide := New(st, defaultCfg())
	if results, _ := wide.Search(context.Background(), "alpha zeta", 10, 0); len(results) != 1 {
		t.Fatalf("wide search did not match: %+v", results)
	}
}

func TestTemporalGapPolicy(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{0, 1000, "alpha"},
		{12000, 13000, "omega"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())
	if results, _ := svc.Search(context.Background(), "alpha omega", 10, 0); len(results) != 0 {
		t.Fatalf("match bridged a long temporal gap: %+v", results)
	}
	if results, _ := svc.Search(context.Background(), "alpha", 10, 0); len(results) != 1 {
		t.Fatalf("single term alpha failed: %+v", results)
	}
	if results, _ := svc.Search(context.Background(), "omega", 10, 0); len(results) != 1 {
		t.Fatalf("single term omega failed: %+v", results)
	}
}

func TestOverlappingWindowDeduplication(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{1000, 2000, "the first line"},
		{2000, 3000, "the second line"},
		{3000, 4000, "the third line"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())
	results, err := svc.Search(context.Background(), "the", 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 3 {
		t.Fatalf("results = %d, want 3 distinct occurrences (%+v)", len(results), results)
	}
	seen := map[int64]bool{}
	for _, r := range results {
		if seen[r.StartMS] {
			t.Fatalf("duplicate start %d", r.StartMS)
		}
		seen[r.StartMS] = true
	}
}

func TestAlternateVersionsRemainDistinct(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/v1.mkv", "Movie Disc One", []cueSpec{{1000, 2000, "hello there world"}}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	indexFixture(t, st, "/media/v2.mkv", "Movie Disc Two", []cueSpec{{5000, 6000, "hello there world"}}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())
	results, err := svc.Search(context.Background(), `"hello there"`, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 2 {
		t.Fatalf("results = %d, want 2 alternate versions", len(results))
	}
	if results[0].FileID == results[1].FileID {
		t.Fatal("alternate versions collapsed into one source")
	}
}

func TestSingleWordAndCaseFolding(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{1000, 2000, "Café life is naïve"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())
	for _, q := range []string{"cafe", "CAFE", "naive"} {
		results, err := svc.Search(context.Background(), q, 10, 0)
		if err != nil {
			t.Fatal(err)
		}
		if len(results) != 1 {
			t.Fatalf("query %q: results = %d, want 1", q, len(results))
		}
	}
}

func TestPagination(t *testing.T) {
	st := testStore(t)
	var cues []cueSpec
	for i := 0; i < 10; i++ {
		cues = append(cues, cueSpec{start: int64(i * 1000), end: int64(i*1000 + 900), text: "target word here"})
	}
	indexFixture(t, st, "/media/movie.mkv", "Movie", cues, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, defaultCfg())
	page1, err := svc.Search(context.Background(), "target", 4, 0)
	if err != nil {
		t.Fatal(err)
	}
	page2, err := svc.Search(context.Background(), "target", 4, 4)
	if err != nil {
		t.Fatal(err)
	}
	if len(page1) != 4 || len(page2) != 4 {
		t.Fatalf("pages = %d, %d", len(page1), len(page2))
	}
	if page1[0].StartMS == page2[0].StartMS {
		t.Fatal("pagination returned the same first result")
	}
}

func TestParseQuery(t *testing.T) {
	q, err := ParseQuery(`"bad feeling" about`)
	if err != nil {
		t.Fatal(err)
	}
	if len(q.Elements) != 2 {
		t.Fatalf("elements = %d, want 2", len(q.Elements))
	}
	if q.Elements[0].Kind != ElementPhrase || len(q.Elements[0].Tokens) != 2 {
		t.Fatalf("element 0 = %+v", q.Elements[0])
	}
	if q.Elements[1].Kind != ElementTerm {
		t.Fatalf("element 1 = %+v", q.Elements[1])
	}
	if _, err := ParseQuery(""); err != ErrEmptyQuery {
		t.Fatalf("empty query error = %v", err)
	}
	if _, err := ParseQuery(`"unbalanced`); err != ErrUnbalancedQuote {
		t.Fatalf("unbalanced error = %v", err)
	}
	fts := q.BuildFTS()
	if fts != `"bad feeling" AND "about"` {
		t.Fatalf("fts = %s", fts)
	}
}

func TestSupportedSpanCrossesCueBoundaries(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{0, 1000, strings.Repeat("x ", 39) + "alpha"},
		{1000, 2000, "beta " + strings.Repeat("y ", 39)},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 30})
	results, err := svc.Search(context.Background(), `"alpha beta"`, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 || results[0].StartMS != 0 {
		t.Fatalf("boundary-crossing phrase results = %+v, want one at 0", results)
	}
}

func TestSupportedSpanAcrossManyShortCues(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{0, 100, "one"}, {100, 200, "two"}, {200, 300, "three"},
		{300, 400, "four"}, {400, 500, "five"}, {500, 600, "six"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 30})
	results, err := svc.Search(context.Background(), `"one two three four five six"`, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 || results[0].StartMS != 0 {
		t.Fatalf("six-cue phrase results = %+v, want one at 0", results)
	}
}

func TestQueryLongerThanSupportedSpanIsRejected(t *testing.T) {
	st := testStore(t)
	long := strings.TrimSpace(strings.Repeat("word ", 31))
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{{0, 1000, long}}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 30})
	if _, err := svc.Search(context.Background(), `"`+long+`"`, 10, 0); !errors.Is(err, ErrQueryTooLong) {
		t.Fatalf("31-token phrase error = %v, want ErrQueryTooLong", err)
	}
}

func TestPhraseUsesPhraseBudgetNotNearSpan(t *testing.T) {
	st := testStore(t)
	phrase := strings.TrimSpace(strings.Repeat("word ", 31))
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{{0, 1000, phrase}}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 60, MaxGapMS: 3000})
	svc := New(st, Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 60})
	results, err := svc.Search(context.Background(), `"`+phrase+`"`, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		t.Fatalf("31-token exact phrase results = %d, want 1", len(results))
	}
	// Unquoted nearby-word queries stay bounded by their own explicit term
	// limit rather than silently missing.
	if _, err := svc.Search(context.Background(), phrase, 10, 0); !errors.Is(err, ErrQueryTooLarge) {
		t.Fatalf("31-term unquoted error = %v, want ErrQueryTooLarge", err)
	}
}

func TestLaterMatchDoesNotHideEarlierOccurrence(t *testing.T) {
	st := testStore(t)
	indexFixture(t, st, "/media/movie.mkv", "Movie", []cueSpec{
		{0, 1000, "alpha x beta x x x"},
		{3000, 4000, "alpha beta"},
	}, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	svc := New(st, Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 30})
	results, err := svc.Search(context.Background(), "alpha beta", 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	starts := map[int64]bool{}
	for _, r := range results {
		starts[r.StartMS] = true
	}
	if !starts[0] || !starts[3000] || len(results) != 2 {
		t.Fatalf("results = %+v, want distinct hits at 0 and 3000", results)
	}
}

func TestUnselectedSourcesDoNotConsumeCandidateCap(t *testing.T) {
	st := testStore(t)
	ctx := context.Background()
	res, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "movie.mkv", Path: "/media/movie.mkv",
		Size: 10, MtimeNS: 1, Title: "Movie", ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	mkSource := func(identity string, cues []store.Cue) int64 {
		t.Helper()
		id, err := st.UpsertSubtitleSource(ctx, store.SubtitleSource{
			FileID: res.ID, Identity: identity, Kind: "sidecar", Format: "srt", Language: "en", Candidate: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := st.ReplaceSourceIndex(ctx, id, cues, BuildPassages(cues, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})); err != nil {
			t.Fatal(err)
		}
		return id
	}
	mkSource("unselected", []store.Cue{{Ord: 0, Norm: "needle"}})
	selected := mkSource("selected", []store.Cue{{Ord: 0, Norm: "needle extra words"}})
	if err := st.SetSelection(ctx, res.ID, &selected, "auto", "test"); err != nil {
		t.Fatal(err)
	}
	candidates, err := st.SearchCandidates(ctx, `"needle"`, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(candidates) != 1 || candidates[0].SourceID != selected {
		t.Fatalf("candidates at cap 1 = %+v, want only the selected source", candidates)
	}
}

func TestBuildPassagesRespectsGapAndBudget(t *testing.T) {
	cues := []store.Cue{
		{Ord: 0, StartMS: 0, EndMS: 1000, Text: "one two three", Norm: "one two three"},
		{Ord: 1, StartMS: 1100, EndMS: 2000, Text: "four five six", Norm: "four five six"},
		{Ord: 2, StartMS: 20000, EndMS: 21000, Text: "seven eight nine", Norm: "seven eight nine"},
	}
	passages := BuildPassages(cues, PassageConfig{MaxTokens: 60, MaxQueryTokens: 30, MaxGapMS: 3000})
	if len(passages) != 3 {
		t.Fatalf("passages = %d, want 3 (%+v)", len(passages), passages)
	}
	if passages[0].CueStart != 0 || passages[0].CueEnd != 1 {
		t.Fatalf("passage 0 = [%d,%d]", passages[0].CueStart, passages[0].CueEnd)
	}
	if passages[1].CueStart != 1 || passages[1].CueEnd != 1 {
		t.Fatalf("passage 1 = [%d,%d]", passages[1].CueStart, passages[1].CueEnd)
	}
	if passages[2].CueStart != 2 || passages[2].CueEnd != 2 {
		t.Fatalf("passage 2 = [%d,%d]", passages[2].CueStart, passages[2].CueEnd)
	}
	// A window spanning the gap must not exist.
	for _, p := range passages {
		if p.CueStart == 0 && p.CueEnd == 2 {
			t.Fatalf("passage bridged the long gap: %+v", p)
		}
	}
}
