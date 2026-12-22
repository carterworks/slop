package core_test

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"gbsp/core"
)

func content(s string) func() ([]byte, error) {
	return func() ([]byte, error) { return []byte(s), nil }
}

func adapterGame(files ...core.AdapterFile) core.Game {
	g := testGame()
	g.Adapter = core.Adapter{Files: files}
	g.Tiers.Live = "What <the> adapter shows."
	return g
}

func gameFolders(t *testing.T) core.Folders {
	return core.Folders{Install: t.TempDir(), Profile: t.TempDir()}
}

func read(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func assertEntries(t *testing.T, dir string, want ...string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, e := range entries {
		got = append(got, e.Name())
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("%s holds %v, want %v", dir, got, want)
	}
}

func status(t *testing.T, g core.Game, f core.Folders) core.AdapterStatus {
	t.Helper()
	s, err := g.AdapterStatus(f)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestAdapterStatusReportsEachFile(t *testing.T) {
	f := gameFolders(t)
	g := adapterGame(
		core.AdapterFile{Path: "gbsp/missing.ini", Content: content("a")},
		core.AdapterFile{Path: "gbsp/placed.ini", Content: content("b")},
		core.AdapterFile{Path: "gbsp/old.ini", Content: content("new")},
		core.AdapterFile{Path: "gbsp/prebuilt.dll", Content: func() ([]byte, error) { return nil, core.ErrNotBuilt }},
		core.AdapterFile{InProfile: true, Path: "gbsp.ini", Content: content("c")},
	)
	write(t, filepath.Join(f.Install, "gbsp", "placed.ini"), "b")
	write(t, filepath.Join(f.Install, "gbsp", "old.ini"), "old")
	f.Profile = ""

	s := status(t, g, f)
	want := []core.FileState{core.Missing, core.Placed, core.Differs, core.CannotSupply, core.FolderUnknown}
	if len(s.Files) != len(want) {
		t.Fatalf("got %d files, want %d", len(s.Files), len(want))
	}
	for i, w := range want {
		if got := s.Files[i].State; got != w {
			t.Errorf("%s: got %v, want %v", s.Files[i].Path, got, w)
		}
	}
	if !errors.Is(s.Files[3].Err, core.ErrNotBuilt) {
		t.Errorf("cannot-supply error is %v, want ErrNotBuilt", s.Files[3].Err)
	}
}

func TestAdapterStatusReportsEachNeed(t *testing.T) {
	f := gameFolders(t)
	g := testGame()
	g.Adapter.Needs = []core.Need{
		{Name: "loader", Help: "install the loader", Check: func(got core.Folders) core.NeedState {
			if got == f {
				return core.Met
			}
			return core.NotMet
		}},
		{Name: "launch option", Help: "add -gbsp to the launch options", Check: func(core.Folders) core.NeedState { return core.NotMet }},
		{Name: "launcher setting", Help: "turn it on in the launcher", Check: func(core.Folders) core.NeedState { return core.NotChecked }},
	}
	s := status(t, g, f)
	if len(s.Needs) != 3 || s.Needs[0].State != core.Met || s.Needs[1].State != core.NotMet || s.Needs[1].Help != "add -gbsp to the launch options" || s.Needs[2].State != core.NotChecked {
		t.Fatalf("got %+v", s.Needs)
	}
}

func mkdirs(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestInstallPlacesFilesInTheGamesFolders(t *testing.T) {
	f := gameFolders(t)
	mkdirs(t, filepath.Join(f.Install, "engine", "config", "platform", "pc"))
	mkdirs(t, filepath.Join(f.Profile, "BepInEx", "plugins"))
	g := adapterGame(
		core.AdapterFile{Path: "engine/config/platform/pc/gbsp.ini", Content: content("ini")},
		core.AdapterFile{InProfile: true, Path: "BepInEx/plugins/gbsp-big-walk.dll", Content: content("dll")},
	)
	g.Adapter.Needs = []core.Need{{Name: "loader", Help: "install it", Check: func(core.Folders) core.NeedState { return core.NotMet }}}
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	ini := filepath.Join(f.Install, "engine", "config", "platform", "pc", "gbsp.ini")
	if got := read(t, ini); got != "ini" {
		t.Fatalf("ini holds %q", got)
	}
	if got := read(t, filepath.Join(f.Profile, "BepInEx", "plugins", "gbsp-big-walk.dll")); got != "dll" {
		t.Fatalf("dll holds %q", got)
	}
	want := os.FileMode(0o644)
	if runtime.GOOS == "windows" {
		// Windows keeps only a read-only flag, which Go reports as the write bits.
		want = 0o666
	}
	if info, err := os.Stat(ini); err != nil || info.Mode().Perm() != want {
		t.Fatalf("mode %v, want %v, err %v", info.Mode(), want, err)
	}
	assertEntries(t, filepath.Dir(ini), "gbsp.ini")
	for _, file := range status(t, g, f).Files {
		if file.State != core.Placed {
			t.Fatalf("%s is %v after install", file.Path, file.State)
		}
	}
}

func TestInstallLeavesAPlacedFileAlone(t *testing.T) {
	f := gameFolders(t)
	g := adapterGame(core.AdapterFile{Path: "gbsp.ini", Content: content("ini")})
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(f.Install, "gbsp.ini")
	past := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(file, past, past); err != nil {
		t.Fatal(err)
	}
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(file); err != nil || !info.ModTime().Equal(past) {
		t.Fatalf("modified at %v, want %v (err %v)", info.ModTime(), past, err)
	}
}

func TestInstallReplacesAFileThatDiffers(t *testing.T) {
	f := gameFolders(t)
	file := filepath.Join(f.Install, "gbsp.ini")
	write(t, file, "older version")
	if err := adapterGame(core.AdapterFile{Path: "gbsp.ini", Content: content("ini")}).InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	if got := read(t, file); got != "ini" {
		t.Fatalf("holds %q", got)
	}
}

func TestInstallAndRemoveLeaveOtherFilesAlone(t *testing.T) {
	f := gameFolders(t)
	theirs := filepath.Join(f.Install, "config", "game.ini")
	write(t, theirs, "the game's")
	g := adapterGame(core.AdapterFile{Path: "config/gbsp.ini", Content: content("ini")})
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	if got := read(t, theirs); got != "the game's" {
		t.Fatalf("install changed it to %q", got)
	}
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatal(err)
	}
	assertEntries(t, filepath.Dir(theirs), "game.ini")
	if got := read(t, theirs); got != "the game's" {
		t.Fatalf("remove changed it to %q", got)
	}
}

func TestRemoveDeletesOurEmptyFoldersOnly(t *testing.T) {
	f := gameFolders(t)
	mkdirs(t, filepath.Join(f.Install, "mods"))
	g := adapterGame(
		core.AdapterFile{Path: "mods/gbsp/thing.json", Content: content("{}")},
		core.AdapterFile{Path: "mods/gbsp/gbsp-deep/more.json", Content: content("{}")},
		core.AdapterFile{Path: "gbsp-mods/plain/gbsp.ini", Content: content("")},
	)
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatal(err)
	}
	assertEntries(t, f.Install, "mods")
	assertEntries(t, filepath.Join(f.Install, "mods"))
}

func TestInstallCreatesNoFolderThatIsNotOurs(t *testing.T) {
	f := gameFolders(t)
	g := adapterGame(
		core.AdapterFile{Path: "gbsp.ini", Content: content("")},
		core.AdapterFile{Path: "loader/plugins/gbsp-thing.dll", Content: content("x")},
	)
	err := g.InstallAdapter(f)
	if err == nil || !strings.Contains(err.Error(), filepath.Join(f.Install, "loader", "plugins")) {
		t.Fatalf("install without the loader's folder: %v, want an error naming it", err)
	}
	assertEntries(t, f.Install)
	if got := status(t, g, f).Files[1].State; got != core.Missing {
		t.Fatalf("state %v, want missing", got)
	}
}

func TestRemoveDeletesOurFolderWithWhatTheAdapterWroteInIt(t *testing.T) {
	f := gameFolders(t)
	mods := filepath.Join(f.Install, "mods")
	write(t, filepath.Join(mods, "other", "mod.xml"), "another mod")
	write(t, filepath.Join(mods, "gbsp-other", "mod.xml"), "a gbsp-named folder no file of ours is in")
	write(t, filepath.Join(mods, "not-gbsp.txt"), "gbsp later in the name")
	g := adapterGame(
		core.AdapterFile{Path: "mods/gbsp/mod.xml", Content: content("<Mod/>")},
		core.AdapterFile{Path: "mods/gbsp/init.lua", Content: content("--")},
	)
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(mods, "gbsp", "live.json"), "{}")
	write(t, filepath.Join(mods, "gbsp", "cache", "run.json"), "{}")
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatal(err)
	}
	assertEntries(t, mods, "gbsp-other", "not-gbsp.txt", "other")
	assertEntries(t, filepath.Join(mods, "other"), "mod.xml")
	assertEntries(t, filepath.Join(mods, "gbsp-other"), "mod.xml")
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatalf("a second remove: %v", err)
	}
}

func symlink(t *testing.T, target, link string) {
	t.Helper()
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("cannot make a symbolic link here: %v", err)
	}
}

func TestRemoveDeletesALinkAndNotWhatItPointsAt(t *testing.T) {
	g := adapterGame(core.AdapterFile{Path: "mods/gbsp/thing.json", Content: content("{}")})
	for name, link := range map[string]string{"our folder is a link": "gbsp", "our folder holds a link": "gbsp/linked"} {
		t.Run(name, func(t *testing.T) {
			f := gameFolders(t)
			outside := t.TempDir()
			write(t, filepath.Join(outside, "thing.json"), "not the game's")
			write(t, filepath.Join(outside, "keep.txt"), "not the game's")
			mkdirs(t, filepath.Join(f.Install, "mods", filepath.Dir(link)))
			symlink(t, outside, filepath.Join(f.Install, "mods", filepath.FromSlash(link)))
			if err := g.RemoveAdapter(f); err != nil {
				t.Fatal(err)
			}
			assertEntries(t, filepath.Join(f.Install, "mods"))
			assertEntries(t, outside, "keep.txt", "thing.json")
		})
	}
}

func TestInstallPlacesNothingThroughALinkInOurFolder(t *testing.T) {
	for name, link := range map[string]string{"our folder is a link": "gbsp", "our folder holds a link": "gbsp/linked"} {
		t.Run(name, func(t *testing.T) {
			f := gameFolders(t)
			outside := t.TempDir()
			write(t, filepath.Join(outside, "thing.json"), "not the game's")
			mkdirs(t, filepath.Join(f.Install, "mods", filepath.Dir(link)))
			symlink(t, outside, filepath.Join(f.Install, "mods", filepath.FromSlash(link)))
			g := adapterGame(
				core.AdapterFile{Path: "mods/gbsp/first.json", Content: content("{}")},
				core.AdapterFile{Path: "mods/" + link + "/thing.json", Content: content("{}")},
			)
			err := g.InstallAdapter(f)
			if err == nil || !strings.Contains(err.Error(), filepath.Join(f.Install, "mods", filepath.FromSlash(link))) || !strings.Contains(err.Error(), "link") {
				t.Fatalf("install through a link: %v, want an error naming the link", err)
			}
			assertEntries(t, outside, "thing.json")
			if got := read(t, filepath.Join(outside, "thing.json")); got != "not the game's" {
				t.Fatalf("install changed it to %q", got)
			}
			if link != "gbsp" {
				assertEntries(t, filepath.Join(f.Install, "mods", "gbsp"), "linked")
			}
		})
	}
}

func TestInstallAndRemoveRefuseALinkAboveOurFolder(t *testing.T) {
	f := gameFolders(t)
	shared := t.TempDir()
	theirs := filepath.Join(shared, "gbsp", "thing.json")
	write(t, theirs, "not the game's")
	mods := filepath.Join(f.Install, "mods")
	symlink(t, shared, mods)
	g := adapterGame(core.AdapterFile{Path: "mods/gbsp/thing.json", Content: content("{}")})
	for verb, do := range map[string]func(core.Folders) error{"install": g.InstallAdapter, "remove": g.RemoveAdapter} {
		if err := do(f); err == nil || !strings.Contains(err.Error(), mods) || !strings.Contains(err.Error(), "link") {
			t.Errorf("%s through a link: %v, want an error naming the link", verb, err)
		}
		if got := read(t, theirs); got != "not the game's" {
			t.Fatalf("%s changed it to %q", verb, got)
		}
	}
}

func TestInstallAndRemoveWorkInAGameFolderThatIsALink(t *testing.T) {
	library := t.TempDir()
	f := core.Folders{Install: filepath.Join(t.TempDir(), "Game")}
	symlink(t, library, f.Install)
	// Under Wine, cleaning up the folder that holds the link fails while the link is in it.
	t.Cleanup(func() { os.Remove(f.Install) })
	g := adapterGame(core.AdapterFile{Path: "gbsp/thing.json", Content: content("{}")})
	if err := g.InstallAdapter(f); err != nil {
		t.Fatal(err)
	}
	if got := read(t, filepath.Join(library, "gbsp", "thing.json")); got != "{}" {
		t.Fatalf("holds %q", got)
	}
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatal(err)
	}
	assertEntries(t, library)
}

func TestRemoveWhenNotInstalledSucceeds(t *testing.T) {
	f := gameFolders(t)
	g := adapterGame(
		core.AdapterFile{Path: "mods/gbsp/thing.json", Content: content("{}")},
		core.AdapterFile{InProfile: true, Path: "gbsp.ini", Content: content("")},
	)
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatal(err)
	}
	f.Profile = ""
	if err := g.RemoveAdapter(f); err != nil {
		t.Fatal(err)
	}
	assertEntries(t, f.Install)
}

func TestInstallPlacesNothingWhenAFileCannotBe(t *testing.T) {
	failing := func() ([]byte, error) { return nil, core.ErrNotBuilt }
	for name, tc := range map[string]struct {
		profileKnown bool
		second       core.AdapterFile
		wantErr      string
	}{
		"unknown root":    {false, core.AdapterFile{InProfile: true, Path: "gbsp.ini", Content: content("x")}, "profile"},
		"failing content": {true, core.AdapterFile{Path: "gbsp/plugin.dll", Content: failing}, "gbsp/plugin.dll"},
	} {
		t.Run(name, func(t *testing.T) {
			f := gameFolders(t)
			if !tc.profileKnown {
				f.Profile = ""
			}
			g := adapterGame(core.AdapterFile{Path: "gbsp/first.ini", Content: content("x")}, tc.second)
			err := g.InstallAdapter(f)
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("got error %v, want one naming %q", err, tc.wantErr)
			}
			assertEntries(t, f.Install)
			if f.Profile != "" {
				assertEntries(t, f.Profile)
			}
		})
	}
}

func TestInvalidAdapterIsRejected(t *testing.T) {
	ok := core.AdapterFile{Path: "gbsp.ini", Content: content("")}
	for path, files := range map[string][]core.AdapterFile{
		"config/game.ini":    {{Path: "config/game.ini", Content: content("")}},
		"":                   {{Path: "", Content: content("")}},
		"/gbsp.ini":          {{Path: "/gbsp.ini", Content: content("")}},
		"../gbsp.ini":        {{Path: "../gbsp.ini", Content: content("")}},
		"gbsp/../game.ini":   {{Path: "gbsp/../game.ini", Content: content("")}},
		"./gbsp.ini":         {{Path: "./gbsp.ini", Content: content("")}},
		"gbsp//a.ini":        {{Path: "gbsp//a.ini", Content: content("")}},
		`gbsp\a.ini`:         {{Path: `gbsp\a.ini`, Content: content("")}},
		"C:/gbsp.ini":        {{Path: "C:/gbsp.ini", Content: content("")}},
		"gbsp.ini twice":     {ok, ok},
		"gbsp.ini no source": {{Path: "gbsp.ini"}},
	} {
		t.Run(path, func(t *testing.T) {
			g := adapterGame(files...)
			want := strings.TrimSuffix(strings.TrimSuffix(path, " twice"), " no source")
			for _, err := range []error{g.ValidateAdapter(), handlerErr(g)} {
				if err == nil || !strings.Contains(err.Error(), "test-game") || !strings.Contains(err.Error(), strconv.Quote(want)) {
					t.Fatalf("got error %v, want one naming the game and %q", err, want)
				}
			}
		})
	}
}

func TestNeedWithoutCheckIsRejected(t *testing.T) {
	g := testGame()
	g.Adapter.Needs = []core.Need{{Name: "loader", Help: "install it"}}
	if err := handlerErr(g); err == nil || !strings.Contains(err.Error(), `"loader"`) {
		t.Fatalf("got error %v, want one naming the need", err)
	}
}

func TestSameAdapterPathUnderBothRootsIsValid(t *testing.T) {
	g := adapterGame(
		core.AdapterFile{Path: "gbsp.ini", Content: content("")},
		core.AdapterFile{InProfile: true, Path: "gbsp.ini", Content: content("")},
	)
	if err := g.ValidateAdapter(); err != nil {
		t.Fatal(err)
	}
}

func handlerErr(g core.Game) error {
	_, err := core.Hub{Games: []core.Game{g}}.Handler()
	return err
}
