package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"gbsp/games/demo"
)

// parsed is every Go file under dir, from the repo's root, with tests left out, by its path.
func parsed(t *testing.T, dir string, mode parser.Mode) (*token.FileSet, map[string]*ast.File) {
	t.Helper()
	repo := filepath.Join("..", "..")
	fset := token.NewFileSet()
	files := map[string]*ast.File{}
	err := filepath.WalkDir(filepath.Join(repo, dir), func(path string, d fs.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		// A game's tools are for working on it, not part of the hub.
		case d.IsDir() && (d.Name() == "node_modules" || d.Name() == "tools"):
			return filepath.SkipDir
		case d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go"):
			return nil
		}
		f, err := parser.ParseFile(fset, path, nil, mode)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(repo, path)
		files[filepath.ToSlash(rel)] = f
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return fset, files
}

// A route a browser can reach with another method could change the game, the PC or the hub.
func TestEveryRouteOfTheHubIsGet(t *testing.T) {
	for _, dir := range []string{"core", "cmd/gbsp"} {
		fset, files := parsed(t, dir, 0)
		for path, f := range files {
			ast.Inspect(f, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok || len(call.Args) == 0 {
					return true
				}
				if sel, ok := call.Fun.(*ast.SelectorExpr); !ok || sel.Sel.Name != "Handle" && sel.Sel.Name != "HandleFunc" {
					return true
				}
				if pattern, ok := leadingString(call.Args[0]); !ok || !strings.HasPrefix(pattern, "GET ") {
					t.Errorf("%s:%d: the route %s answers more than GET: the hub only reads a game (CONTRIBUTING rule 1), and what changes one is a command run on the gaming PC; start each pattern with the text \"GET \", as a game plugin's mount does", path, fset.Position(call.Pos()).Line, types.ExprString(call.Args[0]))
				}
				return true
			})
		}
	}
}

// leadingString is the text a pattern such as "GET /"+name starts with, if it starts with text.
func leadingString(e ast.Expr) (string, bool) {
	switch e := e.(type) {
	case *ast.BinaryExpr:
		return leadingString(e.X)
	case *ast.BasicLit:
		s, err := strconv.Unquote(e.Value)
		return s, err == nil
	}
	return "", false
}

func TestCoreNamesNoGame(t *testing.T) {
	named := map[string]bool{}
	for _, g := range append(slices.Clone(games), demo.Game) {
		named[g.ID], named[g.Name] = true, true
	}
	fset, files := parsed(t, "core", 0)
	for path, f := range files {
		ast.Inspect(f, func(n ast.Node) bool {
			lit, ok := n.(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			s, _ := strconv.Unquote(lit.Value)
			// Split as a path or a config key is, not on spaces: "no control characters" is English.
			for _, word := range append(strings.FieldsFunc(s, func(r rune) bool { return strings.ContainsRune(`/\.:`, r) }), s) {
				if named[word] {
					t.Errorf("%s:%d: %q names the game %q: core knows nothing about any game (CONTRIBUTING rule 3), so put what one game needs in its game plugin, or give core.Game a field that every game can set", path, fset.Position(lit.Pos()).Line, s, word)
					break
				}
			}
			return true
		})
	}
}

// net/url is how a Read gets its query; the rest of net would let a game plugin serve or fetch.
func TestGamePluginsNeitherServeNorFetch(t *testing.T) {
	_, files := parsed(t, "games", parser.ImportsOnly)
	for path, f := range files {
		for _, spec := range f.Imports {
			imported, _ := strconv.Unquote(spec.Path.Value)
			if (imported == "net" || strings.HasPrefix(imported, "net/")) && imported != "net/url" {
				t.Errorf("%s imports %s: a game plugin has no routes of its own and downloads nothing (CONTRIBUTING rules 1 and 8, ADR 0006); its reader returns documents for core to serve, from the player's own files", path, imported)
			}
		}
	}
}

// A name list is easy to slip past on purpose, but it stops the adapter that reaches for a listener
// because serving its state looked simpler than writing it.
var socketAPI = regexp.MustCompile(`(?i)\b(System\.Net|(web)?sockets?|(http|tcp)listener|(tcp|udp|http|web)client|UnityWebRequest)\b`)

func TestAdaptersOpenNoSocket(t *testing.T) {
	comment := map[string]string{".cs": "//", ".lua": "--", ".js": "//", ".mjs": "//", ".py": "#"}
	repo := filepath.Join("..", "..")
	adapters, _ := filepath.Glob(filepath.Join(repo, "games", "*", "adapter"))
	for _, adapter := range adapters {
		err := filepath.WalkDir(adapter, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			// Declarations name the game's own code, which may well talk to the network.
			if d.IsDir() && (d.Name() == "declarations" || d.Name() == "dist") {
				return filepath.SkipDir
			}
			marker, ok := comment[filepath.Ext(path)]
			if d.IsDir() || !ok {
				return nil
			}
			text, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(repo, path)
			for i, line := range strings.Split(string(text), "\n") {
				code, _, _ := strings.Cut(line, marker)
				if found := socketAPI.FindString(code); found != "" {
					t.Errorf("%s:%d uses %s: an adapter writes state files and never opens a socket (CONTRIBUTING rule 7, ADR 0002); write each one to a temporary file and rename it into place, as games/big-walk/adapter/Output.cs does", filepath.ToSlash(rel), i+1, found)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestTheHubNeedsOnlyTheStandardLibrary(t *testing.T) {
	mod, err := os.ReadFile(filepath.Join("..", "..", "go.mod"))
	if err != nil {
		t.Fatal(err)
	}
	for line := range strings.Lines(string(mod)) {
		if strings.HasPrefix(line, "require") {
			t.Errorf("go.mod has %q: the hub is Go's standard library only (CONTRIBUTING rule 2); port the code you need into the game plugin and keep its licence beside it", strings.TrimSpace(line))
		}
	}
}

// A tier that is not built still has notes saying what was tried (ADR 0009).
func TestEveryBuiltInGameHasNotesOnEachTierItDoesNotServe(t *testing.T) {
	for _, g := range games {
		notes, err := os.ReadFile(filepath.Join("..", "..", "games", g.ID, "NOTES.md"))
		if err != nil {
			t.Errorf("%s has no notes: %v", g.ID, err)
			continue
		}
		for tier, served := range map[string]bool{"Live": g.Tiers.Live != "", "Saves": g.Tiers.Saves != ""} {
			heading := "\n## " + tier + " tier"
			if !served && !strings.Contains("\n"+string(notes), heading) {
				t.Errorf("games/%s/NOTES.md has no %q heading for the tier it does not serve", g.ID, strings.TrimPrefix(heading, "\n"))
			}
		}
	}
}

func TestEveryBuiltInGameHasAnOwnerAndACheck(t *testing.T) {
	for _, g := range append(slices.Clone(games), demo.Game) {
		if g.Owner == "" {
			t.Errorf("%s has no owner", g.ID)
		}
		if g.Checked.Date == "" {
			if g.ID != demo.Game.ID {
				t.Errorf("%s was never checked against the real game", g.ID)
			}
			continue
		}
		if _, err := time.Parse(time.DateOnly, g.Checked.Date); err != nil || g.Checked.Build == "" {
			t.Errorf("%s: checked %+v: want a 2006-01-02 date and a build (%v)", g.ID, g.Checked, err)
		}
	}
}

// Forgetting a step of "Adding a game plugin" leaves a game the hub never serves, or serves
// without its client, and nothing else would say so until a player looked.
func TestEveryGamePluginIsBuiltIntoTheHub(t *testing.T) {
	repo := filepath.Join("..", "..")
	served := map[string]bool{}
	for _, g := range append(slices.Clone(games), demo.Game) {
		served[g.ID] = true
		if _, err := os.Stat(filepath.Join(repo, "games", g.ID)); err != nil {
			t.Errorf("there is no games/%s: a game's id is the name of its game plugin's folder", g.ID)
		}
	}
	flake, err := os.ReadFile(filepath.Join(repo, "flake.nix"))
	if err != nil {
		t.Fatal(err)
	}
	folders, err := os.ReadDir(filepath.Join(repo, "games"))
	if err != nil {
		t.Fatal(err)
	}
	for _, folder := range folders {
		id := folder.Name()
		if code, _ := filepath.Glob(filepath.Join(repo, "games", id, "*.go")); len(code) > 0 && !served[id] {
			t.Errorf("games/%s is a game plugin the hub does not serve: add its Game to the games list in cmd/gbsp/main.go, with \"%s\" as its ID", id, id)
		}
		copyClient := "cp -r ${clients}/" + id + "/. games/" + id + "/client/dist/"
		if _, err := os.Stat(filepath.Join(repo, "games", id, "client", "package.json")); err == nil && !strings.Contains(string(flake), copyClient) {
			t.Errorf("flake.nix does not put games/%s's client in the hub: add `%s` to the hub's preBuild", id, copyClient)
		}
	}
}

// A built client or adapter in git would go to players in place of what CI builds from source.
func TestNothingBuiltIsCommitted(t *testing.T) {
	out, err := exec.Command("git", "-C", filepath.Join("..", ".."), "ls-files", "-z").Output()
	if err != nil {
		t.Skip("not in a git checkout, as in the Nix build:", err)
	}
	for _, path := range strings.Split(strings.TrimRight(string(out), "\x00"), "\x00") {
		built := slices.Contains(strings.Split(path, "/"), "dist") && filepath.Base(path) != ".gitignore"
		if ext := strings.ToLower(filepath.Ext(path)); built || ext == ".dll" || ext == ".exe" {
			t.Errorf("%s is committed: nothing built is (ADR 0008); CI builds every client and adapter from source, and only dist/.gitignore is tracked in a dist folder: remove it with `git rm --cached %s`", path, path)
		}
	}
}

// The README's table is kept in step with each game's Tiers by hand; this says when it is not.
func TestTheDocsSayWhatEachGameShows(t *testing.T) {
	readme, err := os.ReadFile(filepath.Join("..", "..", "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(readme)
	sections := readRepoFile(t, "docs/games.md")
	for _, g := range games {
		if !strings.Contains(sections, "\n## "+g.Name+"\n") {
			t.Errorf("docs/games.md has no \"## %s\" section telling a player what, if anything, to do for the game", g.Name)
		}
		var row []string
		for line := range strings.Lines(text) {
			if strings.HasPrefix(line, "| "+g.Name+" |") {
				row = strings.Split(strings.Trim(strings.TrimSpace(line), "| "), " | ")
			}
		}
		if len(row) != 3 {
			t.Errorf("README.md's table \"What each game shows\" has no row for %s", g.Name)
			continue
		}
		for i, tier := range []string{g.Tiers.Saves, g.Tiers.Live} {
			switch cell, want := row[i+1], strings.TrimSuffix(tier, "."); {
			case tier == "" && !strings.HasPrefix(cell, "None"):
				t.Errorf("README.md's table says %s shows %q, but it has no such tier: say \"None exists\" or \"None yet\"", g.Name, cell)
			case tier != "" && cell != want:
				t.Errorf("README.md's table says %s shows %q, but its Tiers say %q", g.Name, cell, want)
			}
		}
	}
}
