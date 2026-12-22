// Package questlog joins a save's journal with the names table into the quest
// log a player would read in game.
package questlog

import (
	"cmp"
	"slices"
	"strings"

	"gbsp/games/cyberpunk-2077/journal"
	"gbsp/games/cyberpunk-2077/save"
)

type Log struct {
	Active    []Quest `json:"active"`
	Succeeded []Quest `json:"succeeded"`
	Failed    []Quest `json:"failed"`
}

// Quest carries Description and Objectives only while it is active.
type Quest struct {
	Title       string      `json:"title"`
	Type        string      `json:"-"`
	Kind        string      `json:"kind,omitempty"`
	Path        string      `json:"path"`
	Tracked     bool        `json:"tracked,omitempty"`
	Description string      `json:"description,omitempty"`
	Objectives  []Objective `json:"objectives,omitempty"`
}

type Objective struct {
	Text     string `json:"text"`
	Optional bool   `json:"optional,omitempty"`
	Counter  uint32 `json:"counter,omitempty"`
	Tracked  bool   `json:"tracked,omitempty"`
}

// listGroups are the groups of the game's quest list in its order, as the
// game's quest log script sorts them. A type in none of them sorts first, as
// the script's group for an unknown type does.
//
// They are written here, against the rule that a game's values come from its
// data, because the game holds them nowhere but in that script's compiled
// code: no table, resource or enum gives the groups or their order, and the
// script's source is not shipped. Reading them would mean decoding the
// script bundle, r6/cache/final.redscripts, down to one function's
// bytecode, a decompiler's work, and recognising there the calls that make
// the groups. Check them against the game's journal after an update.
var listGroups = [][]string{
	{journal.DefaultQuestType},
	{"SideQuest", "MinorQuest", "CourierSideQuest"},
	{"StreetStory"},
	{"CyberPsycho"},
	{"Contract"},
	{"ApartmentQuest"},
	{"CourierQuest"},
}

// kinds are GBSP's names for the types the client labels and lists apart; a quest of any other
// type has none. They are written here for the reason listGroups is: the game ties a label to its
// quest types only in its scripts' compiled code.
var kinds = map[string]string{
	journal.DefaultQuestType: "main-job", "SideQuest": "side-job", "MinorQuest": "side-job", "StreetStory": "gig",
	"Contract": "contract", "CyberPsycho": "cyberpsycho", "VehicleQuest": "vehicle",
}

type stamped struct {
	quest Quest
	// updated is when the game's list says the quest was last updated: the
	// newest timestamp among the entries listedUnder places under it.
	updated, own uint32
}

type orderedObjective struct {
	Objective
	path  string
	order int
}

// Build lists the quests j holds under their states, naming them from t, in
// the order the game's journal screen sorts by "Updated": active quests by
// group, then each list newest first. Records t does not know, and quests it
// does not title, are left out.
func Build(j save.Journal, t journal.Table, male bool) Log {
	text := func(e journal.Entry) string {
		if male && e.MaleText != "" {
			return e.MaleText
		}
		return e.Text
	}
	trackedQuest, _ := questOf(t, j.Tracked)

	quests, active := map[uint32]*stamped{}, map[uint32]*stamped{}
	byState := map[save.State][]*stamped{}
	for _, r := range j.Entries {
		e, ok := t[r.Hash]
		if !ok || e.Kind != journal.Quest || text(e) == "" {
			continue
		}
		q := &stamped{quest: Quest{Title: text(e), Type: e.QuestType, Kind: kinds[e.QuestType], Path: e.Path, Tracked: trackedQuest != 0 && r.Hash == trackedQuest}, own: r.Timestamp}
		quests[r.Hash] = q
		if r.State == save.Active {
			active[r.Hash] = q
		}
		byState[r.State] = append(byState[r.State], q)
	}

	descriptions := map[*stamped][]journal.Entry{}
	states := map[uint32]save.State{}
	for _, r := range j.Entries {
		states[r.Hash] = r.State
	}
	for _, r := range j.Entries {
		if t[r.Hash].Kind == journal.Quest {
			continue
		}
		if h, ok := listedUnder(t, states, r.Hash); ok && quests[h] != nil {
			quests[h].updated = max(quests[h].updated, r.Timestamp)
		}
	}
	for _, r := range j.Entries {
		if e := t[r.Hash]; e.Kind == journal.Description {
			if h, ok := shownUnder(t, states, r.Hash); ok && active[h] != nil {
				descriptions[active[h]] = append(descriptions[active[h]], e)
			}
		}
	}
	for q, list := range descriptions {
		slices.SortFunc(list, func(a, b journal.Entry) int { return cmp.Compare(a.Order, b.Order) })
		var shown []string
		for _, e := range list {
			if s := text(e); s != "" && !slices.Contains(shown, s) {
				shown = append(shown, s)
			}
		}
		q.quest.Description = strings.Join(shown, " ")
	}

	objectives := map[*stamped][]orderedObjective{}
	for _, r := range j.Entries {
		e, ok := t[r.Hash]
		if !ok || e.Kind != journal.Objective || r.State != save.Active {
			continue
		}
		h, ok := questOf(t, r.Hash)
		if q := active[h]; ok && q != nil {
			objectives[q] = append(objectives[q], orderedObjective{
				Objective{text(e), e.Optional, e.Counter, r.Hash == j.Tracked}, e.Path, e.Order,
			})
		}
	}

	// The game lists finished quests as one group, whose update times the
	// script mostly leaves at zero because it skips what is finished; their
	// own timestamps break the tie.
	finish := func(list []*stamped, grouped bool) []Quest {
		slices.SortFunc(list, func(a, b *stamped) int {
			byGroup := 0
			if grouped {
				byGroup = cmp.Compare(group(a.quest.Type), group(b.quest.Type))
			}
			return cmp.Or(
				byGroup,
				-cmp.Compare(a.updated, b.updated),
				-cmp.Compare(a.own, b.own),
				cmp.Compare(a.quest.Path, b.quest.Path),
			)
		})
		out := make([]Quest, len(list))
		for i, q := range list {
			out[i] = q.quest
			objs := objectives[q]
			slices.SortFunc(objs, func(a, b orderedObjective) int {
				return cmp.Or(cmp.Compare(a.order, b.order), cmp.Compare(a.path, b.path))
			})
			for _, o := range objs {
				out[i].Objectives = append(out[i].Objectives, o.Objective)
			}
		}
		return out
	}
	return Log{
		Active:    finish(byState[save.Active], true),
		Succeeded: finish(byState[save.Succeeded], false),
		Failed:    finish(byState[save.Failed], false),
	}
}

func group(questType string) int {
	return slices.IndexFunc(listGroups, func(g []string) bool { return slices.Contains(g, questType) })
}

// listedUnder returns the quest whose entry in the game's quest list counts
// the entry at hash. The walk the game's scripts make for the list and the
// details panel goes down from the quest through active entries and
// inactive map pins only. An entry the save does not record is inactive.
func listedUnder(t journal.Table, states map[uint32]save.State, hash uint32) (uint32, bool) {
	for range len(t) + 1 {
		e, ok := t[hash]
		if !ok {
			return 0, false
		}
		if e.Kind == journal.Quest {
			return hash, true
		}
		s := cmp.Or(states[hash], save.Inactive)
		if s != save.Active && (s != save.Inactive || !strings.HasSuffix(string(e.Kind), "MapPin")) {
			return 0, false
		}
		hash = e.Parent
	}
	return 0, false
}

// questOf walks Parent from hash up to its quest, which is hash itself when it
// names one. The step bound keeps a cyclic table from looping.
func questOf(t journal.Table, hash uint32) (uint32, bool) {
	for range len(t) + 1 {
		e, ok := t[hash]
		if !ok {
			return 0, false
		}
		if e.Kind == journal.Quest {
			return hash, true
		}
		hash = e.Parent
	}
	return 0, false
}

// shownUnder returns the quest whose journal screen shows the description at
// hash. The screen joins the distinct texts of every description that the
// game's scripts reach: they walk down
// from the quest through entries that are not inactive and, below an
// objective, only through active ones. An entry the save does not record is
// inactive.
func shownUnder(t journal.Table, states map[uint32]save.State, hash uint32) (uint32, bool) {
	var chain []uint32
	for range len(t) + 1 {
		e, ok := t[hash]
		if !ok {
			return 0, false
		}
		if e.Kind == journal.Quest {
			break
		}
		chain = append(chain, hash)
		hash = e.Parent
	}
	if t[hash].Kind != journal.Quest {
		return 0, false
	}
	belowObjective := false
	for _, h := range slices.Backward(chain) {
		if s := states[h]; s != save.Active && (belowObjective || (s != save.Succeeded && s != save.Failed)) {
			return 0, false
		}
		belowObjective = belowObjective || t[h].Kind == journal.Objective
	}
	return hash, true
}
