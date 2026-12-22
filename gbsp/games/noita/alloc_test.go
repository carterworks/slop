package noita

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"gbsp/games/noita/wak/waktest"
)

// A mod or a damaged install can make every file the hub reads as large as the limits allow. The
// whole read of the game's data must then still take a bounded amount of memory.
func TestTheGameDataTakesBoundedMemoryAtEveryLimit(t *testing.T) {
	install := t.TempDir()
	icon := madeUpIcon(16)
	icon = append(icon, strings.Repeat("x", maxIcon-len(icon))...)
	pad := strings.Repeat("z", 140)
	entries := func(n int, line func(i int) string) string {
		var b strings.Builder
		for i := range n {
			b.WriteString(line(i))
		}
		return b.String()
	}
	spells := "actions = {\n" + entries(1<<13-1, func(i int) string {
		return fmt.Sprintf("{ id = \"S%d\", name = \"$n\", description = \"$d\", sprite = \"data/i.png\", type = ACTION_TYPE_ZAP, pad = \"%s\" },\n", i, pad)
	}) + "}\n"
	perks := "perk_list = {\n" + entries(1<<13-1, func(i int) string {
		return fmt.Sprintf("{ id = \"P%d\", ui_name = \"$n\", ui_description = \"$d\", ui_icon = \"data/i.png\", pad = \"%s\" },\n", i, pad)
	}) + "}\n"
	files := []waktest.File{
		{Name: spellTypesScript, Data: []byte("ACTION_TYPE_ZAP = 0\n")},
		{Name: spellsScript, Data: []byte(spells)},
		{Name: perksScript, Data: []byte(perks)},
		{Name: "data/i.png", Data: icon},
		{Name: "data/ui_gfx/inventory/item_bg_zap.png", Data: icon},
	}
	index := 0
	for i := 0; index < 4<<20-1<<20; i++ {
		name := fmt.Sprintf("f%06x", i)
		files = append(files, waktest.File{Name: name})
		index += 12 + len(name)
	}
	write := func(name string, data []byte) {
		path := filepath.Join(install, filepath.FromSlash(name))
		os.MkdirAll(filepath.Dir(path), 0o755)
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, f := range files[1:3] {
		if len(f.Data) < maxScript*3/4 || len(f.Data) > maxScript {
			t.Fatalf("%s is %d bytes, not near the limit", f.Name, len(f.Data))
		}
	}
	write(archivePath, waktest.Build(files...))
	long := strings.Repeat("y", 2000)
	write(translationsPath, []byte(",en,xx\nn,Name,\nd,Words,\n"+entries(maxTranslations/2020, func(i int) string {
		return fmt.Sprintf("k%d,%s,\n", i, long)
	})))

	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	_, err := loadGameData(install, "en")
	runtime.ReadMemStats(&after)
	allocated := after.TotalAlloc - before.TotalAlloc
	t.Logf("%.1f MB allocated; %v", float64(allocated)/(1<<20), err)
	if err == nil {
		t.Error("icons past the limit were not refused")
	}
	if allocated > 160<<20 {
		t.Errorf("%d MB allocated", allocated>>20)
	}
}
