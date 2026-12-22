package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode"

	"gbsp/core"
	"gbsp/games/demo"
)

// What the hub serves from a real install is the game's data by definition, so finding it in the
// repo is how rule 5 (ADR 0003) can be checked without a person first judging every name. It lists
// rather than fails: a game's identifiers a reader relies on, a save the owner named with a common
// word and one game's word in another game's plugin are found too, and only a person can tell
// them from data.
func TestListServedGameDataThatIsCommitted(t *testing.T) {
	checkout := os.Getenv("GBSP_GAME_DATA")
	if checkout == "" {
		t.Skip("set GBSP_GAME_DATA to a checkout of GBSP, on a PC with games installed, to look for what the hub serves from them in its tracked files and its branch's commit messages")
	}
	cfg, err := core.LoadConfig(core.DefaultConfigPath())
	if err != nil {
		t.Fatal(err)
	}
	repo := committed(t, checkout)
	common := goWords(t)
	find := findFolders(cfg)
	for _, g := range games {
		t.Run(g.ID, func(t *testing.T) {
			folders := find(g)
			if folders == (core.Folders{}) {
				t.Skipf("%s is not installed, so it was skipped", g.Name)
			}
			found := repo.find(served(t, g, folders), common)
			for _, f := range found {
				t.Logf("%q is committed in %s", f.text, strings.Join(f.where, ", "))
			}
			t.Logf("%d of the strings the hub serves from %s are committed", len(found), g.Name)
		})
	}
}

func TestServedGameDataIsFoundWhereItIsCommitted(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	cache := t.TempDir()
	for _, name := range []string{"HOME", "XDG_CACHE_HOME", "LocalAppData"} {
		t.Setenv(name, cache)
	}
	install, profile := filepath.Join(t.TempDir(), "install"), filepath.Join(t.TempDir(), "profile")
	play(t, install, profile, false)
	fromGame := served(t, demo.Game, core.Folders{Install: install, Profile: profile})
	i := slices.IndexFunc(fromGame, func(s string) bool { return len(wordList(s)) > 1 && unicode.IsUpper([]rune(s)[0]) })
	if i < 0 {
		t.Fatalf("the demo serves no name of more than one word: %q", fromGame)
	}
	name := fromGame[i]

	dir := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir, "-c", "user.name=GBSP", "-c", "user.email=gbsp@example.invalid", "-c", "commit.gpgsign=false"}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	git("init", "-q")
	if err := os.WriteFile(filepath.Join(dir, "NOTES.md"), []byte("The first quest is long.\nIt is ("+name+").\nThat is "+name+"'s.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git("add", "NOTES.md")
	git("commit", "-q", "-m", "Name "+name+" in a message")

	found := committed(t, dir).find(fromGame, goWords(t))
	i = slices.IndexFunc(found, func(f finding) bool { return f.text == name })
	if i < 0 || len(found[i].where) != 3 || found[i].where[0] != "NOTES.md:2" || found[i].where[1] != "NOTES.md:3" || !strings.HasPrefix(found[i].where[2], "the message of commit ") {
		t.Errorf("found %+v, want %q in NOTES.md:2, in its possessive in NOTES.md:3 and in the commit's message", found, name)
	}
	for _, f := range found {
		if !strings.Contains(name, f.text) {
			t.Errorf("found %q in %s, which is either a common word or not committed", f.text, f.where)
		}
	}
}

// served is every string value, and every number with six significant digits or more, in the
// documents the hub serves for g from folders, once each is built. A document is asked for once,
// with no query, so it answers for the newest save.
func served(t *testing.T, g core.Game, folders core.Folders) []string {
	t.Helper()
	base := servedGame(t, g, &folders)
	seen := map[string]bool{}
	var walk func(v any)
	walk = func(v any) {
		switch v := v.(type) {
		case string:
			seen[strings.TrimSpace(v)] = true
		case json.Number:
			if strings.Count(strings.Trim(strings.Map(digitsOnly, v.String()), "0"), "") > 6 {
				seen[v.String()] = true
			}
		case []any:
			for _, x := range v {
				walk(x)
			}
		case map[string]any:
			for _, x := range v {
				walk(x)
			}
		}
	}
	for _, p := range gamePaths(g) {
		if strings.HasSuffix(p, "/") || strings.Contains(p, "/tiles/") {
			continue
		}
		if body, ok := built(t, base+p); !ok {
			t.Logf("GET %s answered %s, so its strings were not looked for", p, body)
		} else {
			d := json.NewDecoder(bytes.NewReader(body))
			d.UseNumber()
			var v any
			if err := d.Decode(&v); err != nil {
				t.Errorf("GET %s: %v", p, err)
			}
			walk(v)
		}
	}
	return slices.Sorted(maps.Keys(seen))
}

func digitsOnly(r rune) rune {
	if r >= '0' && r <= '9' {
		return r
	}
	return -1
}

var client = http.Client{Timeout: time.Minute}

// built waits out a document's 202s, since a big game's first read takes minutes. Only a 200 is
// the game's: any other reply is a message of GBSP's own.
func built(t *testing.T, url string) ([]byte, bool) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Minute)
	if d, ok := t.Deadline(); ok {
		deadline = d.Add(-time.Minute)
	}
	for {
		res, err := client.Get(url)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != http.StatusAccepted {
			return body, res.StatusCode == http.StatusOK
		}
		if time.Now().After(deadline) {
			t.Errorf("GET %s was still being built at the deadline: run again with a longer -timeout", url)
			return nil, false
		}
		time.Sleep(2 * time.Second)
	}
}

// capitalised finds a name inside a longer text, such as a place in a quest's description.
var capitalised = regexp.MustCompile(`\p{Lu}[\p{L}\p{N}_]*(?:[ -]\p{Lu}[\p{L}\p{N}_]*)+`)

// wordsIn is each word's start and end in s: letters, digits and underscores. An apostrophe ends a
// word, so that a name is found in its possessive. Go's own source is too big to read with a regexp
// in a test.
func wordsIn(s string) [][]int {
	var spans [][]int
	start := -1
	for i, r := range s {
		switch {
		case r == '_' || unicode.IsLetter(r) || unicode.IsDigit(r):
			if start < 0 {
				start = i
			}
		case start >= 0:
			spans, start = append(spans, []int{start, i}), -1
		}
	}
	if start >= 0 {
		spans = append(spans, []int{start, len(s)})
	}
	return spans
}

func wordList(s string) []string {
	var ws []string
	for _, w := range wordsIn(s) {
		ws = append(ws, s[w[0]:w[1]])
	}
	return ws
}

type text struct {
	where string
	body  string
	words [][]int // each word's start and end in body
}

type corpus struct {
	texts []text
	at    map[string][][2]int // by word: each text holding it, and the word's index there
}

// committed is the text of every file git tracks in dir, and of every commit message on its
// branch.
func committed(t *testing.T, dir string) corpus {
	t.Helper()
	git := func(args ...string) []byte {
		out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).Output()
		if err != nil {
			t.Fatalf("git %v: %v", args, err)
		}
		return out
	}
	var texts []text
	for _, path := range strings.Split(string(git("ls-files", "-z")), "\x00") {
		body, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(path)))
		if path == "" || err != nil || bytes.IndexByte(body[:min(len(body), 8000)], 0) >= 0 {
			continue
		}
		texts = append(texts, text{where: path, body: string(body)})
	}
	for _, m := range strings.Split(string(git("log", "--format=%x01%h%x00%B")), "\x01") {
		if hash, body, ok := strings.Cut(m, "\x00"); ok {
			texts = append(texts, text{where: "the message of commit " + hash, body: body})
		}
	}
	c := corpus{texts: texts, at: map[string][][2]int{}}
	for i := range c.texts {
		c.texts[i].words = wordsIn(c.texts[i].body)
		for j, w := range c.texts[i].words {
			word := c.texts[i].body[w[0]:w[1]]
			c.at[word] = append(c.at[word], [2]int{i, j})
		}
	}
	return c
}

type finding struct {
	text  string
	where []string
}

// find is where each served string, or a name of two or more capitalised words inside one, is in
// c as whole words, leaving out what is common: one word that Go's own source also uses, or words
// it also holds in a row. Go's source is a large body of English and code that holds no game's
// data and is on every machine that runs this test, so nobody keeps a list of exceptions.
func (c corpus) find(served []string, common words) []finding {
	candidates := map[string]bool{}
	for _, s := range served {
		candidates[s] = true
		for _, name := range capitalised.FindAllString(s, -1) {
			candidates[name] = true
		}
	}
	var found, phrases []finding
	for _, s := range slices.Sorted(maps.Keys(candidates)) {
		ws := wordList(s)
		_, numberErr := strconv.ParseFloat(s, 64)
		if len(ws) == 0 || strings.Count(strings.Map(lettersOnly, s), "") <= 4 && numberErr != nil {
			continue
		}
		where := c.where(ws)
		switch {
		case len(where) == 0 || len(ws) == 1 && common.has(ws[0]):
		case len(ws) > 1 && !slices.ContainsFunc(ws, func(w string) bool { return !common.has(w) }):
			phrases = append(phrases, finding{s, where})
		default:
			found = append(found, finding{s, where})
		}
	}
	held := common.holds(phrases)
	for _, f := range phrases {
		if !held[f.text] {
			found = append(found, f)
		}
	}
	return found
}

func lettersOnly(r rune) rune {
	if unicode.IsLetter(r) {
		return r
	}
	return -1
}

func (c corpus) where(ws []string) []string {
	anchor := 0
	for i, w := range ws {
		if len(c.at[w]) < len(c.at[ws[anchor]]) {
			anchor = i
		}
	}
	var where []string
	for _, at := range c.at[ws[anchor]] {
		t, first := c.texts[at[0]], at[1]-anchor
		if first < 0 || first+len(ws) > len(t.words) ||
			!slices.EqualFunc(t.words[first:first+len(ws)], ws, func(w []int, s string) bool { return t.body[w[0]:w[1]] == s }) {
			continue
		}
		place := t.where
		if !strings.HasPrefix(place, "the message of") {
			place = fmt.Sprintf("%s:%d", place, 1+strings.Count(t.body[:t.words[first][0]], "\n"))
		}
		if !slices.Contains(where, place) {
			where = append(where, place)
		}
	}
	return where
}

type words struct {
	src string
	set map[string]bool
}

func goWords(t *testing.T) words {
	t.Helper()
	out, err := exec.Command("go", "env", "GOROOT").Output()
	if err != nil {
		t.Fatalf("go env GOROOT: %v", err)
	}
	w := words{src: filepath.Join(strings.TrimSpace(string(out)), "src"), set: map[string]bool{}}
	if err := w.each(func(body string) {
		for _, word := range wordList(body) {
			w.set[strings.ToLower(word)] = true
		}
	}); err != nil {
		t.Fatal(err)
	}
	return w
}

func (w words) has(word string) bool { return w.set[strings.ToLower(word)] }

// holds is which of the findings' texts Go's source has as words in a row, as it has "no such
// file".
func (w words) holds(fs []finding) map[string]bool {
	held := map[string]bool{}
	if len(fs) == 0 {
		return held
	}
	w.each(func(body string) {
		row := " " + strings.ToLower(strings.Join(wordList(body), " ")) + " "
		for _, f := range fs {
			if !held[f.text] && strings.Contains(row, " "+strings.ToLower(strings.Join(wordList(f.text), " "))+" ") {
				held[f.text] = true
			}
		}
	})
	return held
}

func (w words) each(do func(body string)) error {
	return filepath.WalkDir(w.src, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		if body, err := os.ReadFile(path); err == nil && bytes.IndexByte(body[:min(len(body), 8000)], 0) < 0 {
			do(string(body))
		}
		return nil
	})
}
