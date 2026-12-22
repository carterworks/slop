package perks

import (
	"os"
	"slices"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/journal"
)

func TestRealTables(t *testing.T) {
	install, profile := os.Getenv("GBSP_CYBERPUNK_DIR"), os.Getenv("GBSP_CYBERPUNK_PROFILE")
	if install == "" {
		t.Skip("set GBSP_CYBERPUNK_DIR to the Cyberpunk 2077 install, and GBSP_CYBERPUNK_PROFILE to its profile folder, to run this test")
	}
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	start := time.Now()
	got, err := Load(install, journal.Language(profile), journal.Resolve)
	if err != nil {
		t.Fatal(err)
	}
	cold := time.Since(start)
	start = time.Now()
	if _, err := Load(install, journal.Language(profile), journal.Resolve); err != nil {
		t.Fatal(err)
	}
	t.Logf("first load %v, second %v", cold, time.Since(start))

	full, perks, owners := 0, 0, map[string]bool{}
	for _, tree := range got.Trees {
		if len(tree.Tiers) == 4 {
			full++
		}
		if tree.Description.Female == "" || tree.Max < 1 {
			t.Errorf("a tree without a description or a maximum: %d tiers", len(tree.Tiers))
		}
		for i, tier := range tree.Tiers {
			if i > 0 && tier.Requires <= tree.Tiers[i-1].Requires || tier.Requires > tree.Max {
				t.Errorf("tier %d of %d requires %d", i, len(tree.Tiers), tier.Requires)
			}
			for _, p := range tier.Perks {
				perks++
				owners[p.ID] = true
				if p.Name.Female == "" || len(p.Levels) == 0 || slices.ContainsFunc(p.Levels, func(l journal.Text) bool { return l.Female == "" }) {
					t.Errorf("perk %d of a tier is not named or described", perks)
				}
			}
		}
	}
	t.Logf("%d trees, %d with four tiers, %d perks, %d skills", len(got.Trees), full, perks, len(got.Skills))
	if full != 5 || len(got.Trees) > 6 || perks < 100 {
		t.Errorf("%d trees, %d of them with four tiers, %d perks", len(got.Trees), full, perks)
	}
	if len(got.Skills) != 5 || slices.ContainsFunc(got.Skills, func(s Skill) bool { return s.Name.Female == "" }) {
		t.Errorf("%d skills, or one unnamed", len(got.Skills))
	}
	if !owners[got.FirstPerk] {
		t.Error("the perk a save leaves unnamed is in no tree")
	}
}
