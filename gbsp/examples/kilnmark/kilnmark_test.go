package kilnmark

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

var start = time.Date(2031, 5, 4, 9, 0, 0, 0, time.UTC)

const probe = "write live/now.json.tmp playSeconds machines rates power stock shipped stats\nrename live/now.json.tmp live/now.json\n"

func newGame(t *testing.T, mods bool, script string) (*Game, string) {
	t.Helper()
	root := t.TempDir()
	g, err := New(Options{Install: filepath.Join(root, "install"), Profile: filepath.Join(root, "profile"), Start: start, Mods: mods})
	if err != nil {
		t.Fatal(err)
	}
	if script != "" {
		path := filepath.Join(root, "install", "mods", "probe", "main.script")
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(script), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return g, root
}

func play(t *testing.T, g *Game, step, total time.Duration) {
	t.Helper()
	for played := time.Duration(0); played < total; played += step {
		if err := g.Step(step); err != nil {
			t.Fatal(err)
		}
	}
}

func snapshot(t *testing.T, root string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || filepath.Base(path) == "main.script" {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		files[filepath.ToSlash(rel)] = info.ModTime().UTC().String() + "\n" + string(data)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func TestAnyStepSizeWritesTheSameFiles(t *testing.T) {
	bySecond, a := newGame(t, true, probe)
	play(t, bySecond, time.Second, 10*time.Minute)
	byMinute, b := newGame(t, true, probe)
	play(t, byMinute, time.Minute, 10*time.Minute)
	first, second := snapshot(t, a), snapshot(t, b)
	if len(first) != len(second) {
		t.Fatalf("%d files against %d", len(first), len(second))
	}
	for name, a := range first {
		if b := second[name]; !bytes.Equal([]byte(a), []byte(b)) {
			t.Errorf("%s differs between step sizes", name)
		}
	}
	for _, want := range []string{"install/data/items.json", "install/mods/probe/live/now.json", "profile/saves/manual-1.kmsave", "profile/saves/autosave-3.kmsave", "profile/settings.json", "profile/mods.log"} {
		if _, ok := first[want]; !ok {
			t.Errorf("no %s after ten minutes", want)
		}
	}
}

func TestAScriptWritesTheValuesItNames(t *testing.T) {
	g, root := newGame(t, true, "# made up\n\nwrite a.json stock power\nwrite b/c.json playSeconds\n")
	play(t, g, time.Second, 90*time.Second)
	var a map[string]json.RawMessage
	readJSON(t, filepath.Join(root, "install", "mods", "probe", "a.json"), &a)
	if keys := slices.Sorted(maps.Keys(a)); !slices.Equal(keys, []string{"power", "stock"}) {
		t.Errorf("a.json holds %v", keys)
	}
	var b struct{ PlaySeconds int }
	readJSON(t, filepath.Join(root, "install", "mods", "probe", "b", "c.json"), &b)
	if b.PlaySeconds != 90 {
		t.Errorf("playSeconds is %d after 90 seconds", b.PlaySeconds)
	}
	if log := readLog(t, root); !strings.HasSuffix(log, "probe: running\n") || strings.Count(log, "\n") != 1 {
		t.Errorf("mods.log is %q", log)
	}
}

func TestNoScriptRunsWithoutMods(t *testing.T) {
	g, root := newGame(t, false, probe)
	play(t, g, time.Second, time.Minute)
	for name := range snapshot(t, root) {
		if strings.HasPrefix(name, "install/mods/") || name == "profile/mods.log" {
			t.Errorf("%s was written with mods not allowed", name)
		}
	}
}

func TestAScriptThatCannotRunIsLoggedOnce(t *testing.T) {
	for _, c := range []struct {
		script, log string
		wrote       bool
	}{
		{"write a.json stock\nwrite b.json nonsense\n", `probe: line 2: no value "nonsense"`, false},
		{"write ../a.json stock\n", `probe: line 1: "../a.json" is not inside the mod's folder`, false},
		{"write /a.json stock\n", `probe: line 1: "/a.json" is not inside the mod's folder`, false},
		{"delete a.json\n", `probe: line 1: no command "delete"`, false},
		{"write a.json\n", "probe: line 1: write wants a file and at least one value", false},
		{"write a.json stock\nrename b.json c.json\n", `probe: line 2: no file "b.json" to rename`, true},
	} {
		g, root := newGame(t, true, c.script)
		play(t, g, time.Second, 5*time.Second)
		if log := readLog(t, root); log != "2031-05-04T09:00:01Z "+c.log+"\n" {
			t.Errorf("%q: mods.log is %q", c.script, log)
		}
		if _, err := os.Stat(filepath.Join(root, "install", "mods", "probe", "a.json")); (err == nil) != c.wrote {
			t.Errorf("%q: a.json written is %v", c.script, err == nil)
		}
	}
}

func TestAScriptCannotWriteThroughALinkOutOfItsFolder(t *testing.T) {
	g, root := newGame(t, true, "write out/a.json stock\n")
	elsewhere := t.TempDir()
	if err := os.Symlink(elsewhere, filepath.Join(root, "install", "mods", "probe", "out")); err != nil {
		t.Skip("cannot make a link here:", err)
	}
	play(t, g, time.Second, time.Second)
	if _, err := os.Stat(filepath.Join(elsewhere, "a.json")); err == nil {
		t.Error("the script wrote outside its folder")
	}
	if log := readLog(t, root); log != "2031-05-04T09:00:01Z probe: line 1: cannot write \"out/a.json\"\n" {
		t.Errorf("mods.log is %q", log)
	}
}

func TestAModIsPickedUpAndDroppedWithinASecond(t *testing.T) {
	g, root := newGame(t, true, "")
	play(t, g, time.Second, 5*time.Second)
	folder := filepath.Join(root, "install", "mods", "probe")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "main.script"), []byte("write a.json playSeconds\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	play(t, g, time.Second, time.Second)
	var a struct{ PlaySeconds int }
	readJSON(t, filepath.Join(folder, "a.json"), &a)
	if a.PlaySeconds != 6 {
		t.Errorf("the script first ran at %d s, not 6", a.PlaySeconds)
	}
	if err := os.RemoveAll(filepath.Join(root, "install", "mods")); err != nil {
		t.Fatal(err)
	}
	play(t, g, time.Second, time.Second)
	if log := readLog(t, root); log != "2031-05-04T09:00:06Z probe: running\n2031-05-04T09:00:07Z probe: gone\n" {
		t.Errorf("mods.log is %q", log)
	}
}

func TestSavesTakeTheirSlotsInTurn(t *testing.T) {
	g, root := newGame(t, false, "")
	play(t, g, time.Minute, 13*time.Minute)
	for slot, want := range map[string]int{"manual-1": 60, "autosave-1": 720, "autosave-2": 360, "autosave-3": 540} {
		s, err := readSave(filepath.Join(root, "profile", "saves", slot+".kmsave"))
		if err != nil {
			t.Fatalf("%s: %v", slot, err)
		}
		if s.Format != 1 || s.PlaySeconds != want || s.Machines["kiln"] == 0 || len(s.Stats) != min(want/60, keptStats) {
			t.Errorf("%s holds format %d, %d s played, %d kilns, %d minutes of stats", slot, s.Format, s.PlaySeconds, s.Machines["kiln"], len(s.Stats))
		}
	}
}

func TestACrashedSaveIsHalfAFileAndTheGameWritesNothingAfter(t *testing.T) {
	g, root := newGame(t, true, probe)
	play(t, g, time.Second, 2*time.Minute)
	g.CrashDuringNextSave()
	play(t, g, time.Second, 2*time.Minute)
	if _, err := readSave(filepath.Join(root, "profile", "saves", "autosave-1.kmsave")); err == nil {
		t.Error("the crashed save can be read")
	}
	var now struct{ PlaySeconds int }
	readJSON(t, filepath.Join(root, "install", "mods", "probe", "live", "now.json"), &now)
	if now.PlaySeconds != 180 {
		t.Errorf("the mod last ran at %d s, not at the crash", now.PlaySeconds)
	}
}

func TestATornWriteIsHalfAFile(t *testing.T) {
	g, root := newGame(t, true, probe)
	play(t, g, time.Second, 5*time.Second)
	g.TearNextWrite()
	play(t, g, time.Second, time.Second)
	var v any
	if data, _ := os.ReadFile(filepath.Join(root, "install", "mods", "probe", "live", "now.json")); json.Unmarshal(data, &v) == nil {
		t.Error("the torn write parses")
	}
}

func readSave(path string) (s saveFile, err error) {
	f, err := os.Open(path)
	if err != nil {
		return s, err
	}
	defer f.Close()
	z, err := gzip.NewReader(f)
	if err != nil {
		return s, err
	}
	return s, json.NewDecoder(z).Decode(&s)
}

func readJSON(t *testing.T, path string, v any) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, v); err != nil {
		t.Fatalf("%s: %v", path, err)
	}
}

func readLog(t *testing.T, root string) string {
	t.Helper()
	data, _ := os.ReadFile(filepath.Join(root, "profile", "mods.log"))
	return string(data)
}
