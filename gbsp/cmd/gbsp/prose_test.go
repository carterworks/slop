package main

import (
	"io/fs"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"unicode"
)

// What .gitignore keeps out of the repo. The tree is walked rather than asked of git because the
// Nix build has no .git.
var unversioned = map[string]bool{"node_modules": true, "dist": true, "specimen-dist": true, "bin": true, "obj": true}

// repoFiles is every file keep accepts, by its slash path from the repo's root.
func repoFiles(t *testing.T, keep func(rel string) bool) []string {
	t.Helper()
	repo := filepath.Join("..", "..")
	var files []string
	err := filepath.WalkDir(repo, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		name := d.Name()
		if d.IsDir() {
			if p != repo && (unversioned[name] || strings.HasPrefix(name, ".") && name != ".agents" && name != ".github") {
				return filepath.SkipDir
			}
			return nil
		}
		rel, _ := filepath.Rel(repo, p)
		if rel = filepath.ToSlash(rel); d.Type().IsRegular() && keep(rel) {
			files = append(files, rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func readRepoFile(t *testing.T, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", filepath.FromSlash(rel)))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

var (
	fence      = regexp.MustCompile("^[ \t]*(```+|~~~+)")
	inlineLink = regexp.MustCompile(`\]\([ \t]*(?:<([^>\n]*)>|([^\s)]+))`)
	refDef     = regexp.MustCompile(`(?m)^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]*)>|(\S+))`)
	heading    = regexp.MustCompile(`(?m)^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$`)
	linkText   = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)
	scheme     = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*:`)
)

// unfenced blanks every line of a fenced code block, keeping the line count.
func unfenced(text string) string {
	lines := strings.Split(text, "\n")
	open := ""
	for i, line := range lines {
		m := fence.FindStringSubmatch(line)
		if open == "" {
			if m == nil {
				continue
			}
			open = m[1]
		} else if m != nil && m[1][0] == open[0] && len(m[1]) >= len(open) && strings.TrimSpace(line) == m[1] {
			open = ""
		}
		lines[i] = ""
	}
	return strings.Join(lines, "\n")
}

// withoutCodeSpans blanks every inline code span, keeping offsets and line breaks.
func withoutCodeSpans(text string) string {
	b := []byte(text)
	run := func(i int) int {
		n := 0
		for i+n < len(b) && b[i+n] == '`' {
			n++
		}
		return n
	}
	for i := 0; i < len(b); {
		if b[i] != '`' {
			i++
			continue
		}
		n, end := run(i), -1
		for j := i + n; j < len(b); {
			if b[j] != '`' {
				j++
				continue
			}
			m := run(j)
			if m == n {
				end = j + m
				break
			}
			j += m
		}
		if end < 0 {
			i += n
			continue
		}
		for ; i < end; i++ {
			if b[i] != '\n' {
				b[i] = ' '
			}
		}
	}
	return string(b)
}

// anchors are the fragments GitHub gives a Markdown file's headings.
func anchors(text string) map[string]bool {
	found, seen := map[string]bool{}, map[string]int{}
	for _, m := range heading.FindAllStringSubmatch(unfenced(text), -1) {
		var slug strings.Builder
		for _, r := range strings.ToLower(linkText.ReplaceAllString(m[1], "$1")) {
			switch {
			case r == ' ':
				slug.WriteByte('-')
			case r == '-' || r == '_' || unicode.IsLetter(r) || unicode.IsDigit(r):
				slug.WriteRune(r)
			}
		}
		s := slug.String()
		if n := seen[s]; n > 0 {
			s += "-" + strconv.Itoa(n)
		}
		seen[slug.String()]++
		found[s] = true
	}
	return found
}

func TestMarkdownLinksResolve(t *testing.T) {
	repo := filepath.Join("..", "..")
	headings := map[string]map[string]bool{}
	for _, md := range repoFiles(t, func(rel string) bool { return strings.HasSuffix(rel, ".md") }) {
		text := withoutCodeSpans(unfenced(readRepoFile(t, md)))
		for _, re := range []*regexp.Regexp{inlineLink, refDef} {
			for _, m := range re.FindAllStringSubmatchIndex(text, -1) {
				target := text[m[4]:m[5]]
				if m[2] >= 0 {
					target = text[m[2]:m[3]]
				}
				if scheme.MatchString(target) {
					continue
				}
				line := 1 + strings.Count(text[:m[0]], "\n")
				escapedPath, escapedFragment, _ := strings.Cut(target, "#")
				escapedPath, _, _ = strings.Cut(escapedPath, "?")
				p, err1 := url.PathUnescape(escapedPath)
				fragment, err2 := url.PathUnescape(escapedFragment)
				if err1 != nil || err2 != nil {
					t.Errorf("%s:%d: the link %q is not a valid URL: escape it as GitHub would, with %%20 for a space", md, line, target)
					continue
				}
				dest := md
				if p != "" {
					dest = path.Join(path.Dir(md), p)
					if strings.HasPrefix(p, "/") {
						dest = path.Clean(p[1:])
					}
					if _, err := os.Stat(filepath.Join(repo, filepath.FromSlash(dest))); err != nil || strings.HasPrefix(dest, "../") {
						t.Errorf("%s:%d: the link %q leads to no file or folder in the repo: a relative link resolves from the folder of the Markdown file it is in, as GitHub resolves it; fix the path, or drop the link", md, line, target)
						continue
					}
				}
				if fragment == "" || !strings.HasSuffix(dest, ".md") {
					continue
				}
				if headings[dest] == nil {
					headings[dest] = anchors(readRepoFile(t, dest))
				}
				if !headings[dest][fragment] {
					t.Errorf("%s:%d: the link %q names no heading in %s: an anchor is a heading as GitHub writes it, lowercased, with punctuation dropped and spaces as hyphens, and -1, -2 after a repeated one; link to a heading that is there", md, line, target, dest)
				}
			}
		}
	}
}

// The words below are held exactly; the glossary's others have right senses here, such as Go's
// http.Handler, the dev shell, a Wine prefix, the Nix store, a map's projection and feeding a
// decoder.
var heldWords = []struct{ word, term string }{
	{"cartridge", "Game plugin"},
	{"daemon", "Hub"},
	{"maintainer", "Owner"},
	{"shim", "Declarations"},
	{"shims", "Declarations"},
	{"frontend", "Client"},
	{"game dir", "Install folder"},
	{"adapter output", "State files"},
	{"prerequisite", "Need"},
	{"game change", "Adapter files"},
	{"mod files", "Adapter files"},
}

var proseExtensions = map[string]bool{
	".md": true, ".go": true, ".ts": true, ".tsx": true, ".mjs": true, ".js": true, ".css": true,
	".sh": true, ".nix": true, ".cs": true, ".lua": true, ".yml": true, ".yaml": true, ".json": true,
	".html": true, "": true,
}

func TestGlossaryWordsToAvoidAreNotUsed(t *testing.T) {
	avoided, term := map[string]string{}, ""
	for line := range strings.Lines(readRepoFile(t, "GLOSSARY.md")) {
		line = strings.TrimSpace(line)
		if name, ok := strings.CutPrefix(line, "**"); ok && strings.HasSuffix(name, "**:") {
			term = strings.TrimSuffix(name, "**:")
		} else if words, ok := strings.CutPrefix(line, "_Avoid_:"); ok {
			avoided[term] = strings.ToLower(words)
		}
	}
	var alternatives []string
	termOf := map[string]string{}
	for _, h := range heldWords {
		if !strings.Contains(avoided[h.term], h.word) {
			t.Errorf("GLOSSARY.md no longer lists %q among the words to avoid for %q: hold in this test only what the glossary's _Avoid_ lines name", h.word, h.term)
		}
		termOf[h.word] = h.term
		alternatives = append(alternatives, strings.ReplaceAll(regexp.QuoteMeta(h.word), " ", `\s+`))
	}
	held := regexp.MustCompile(`(?i)\b(?:` + strings.Join(alternatives, "|") + `)\b`)

	for _, rel := range repoFiles(t, func(rel string) bool {
		return proseExtensions[path.Ext(rel)] && rel != "GLOSSARY.md" && rel != "pnpm-lock.yaml" && rel != "cmd/gbsp/prose_test.go"
	}) {
		text := readRepoFile(t, rel)
		if path.Ext(rel) == "" && !strings.HasPrefix(text, "#!") {
			continue
		}
		n := 0
		for line := range strings.Lines(text) {
			n++
			for _, found := range held.FindAllString(line, -1) {
				word := strings.Join(strings.Fields(strings.ToLower(found)), " ")
				t.Errorf("%s:%d: %q is a word GLOSSARY.md says to avoid for %q: say %q", rel, n, found, termOf[word], strings.ToLower(termOf[word]))
			}
		}
	}
}
