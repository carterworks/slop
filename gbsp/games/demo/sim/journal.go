package sim

import "fmt"

type objective struct {
	ID       string `json:"id"`
	Key      string `json:"key"`
	Optional bool   `json:"optional,omitempty"`
	Total    int    `json:"counterTotal,omitempty"`
}

type quest struct {
	ID         string      `json:"id"`
	Key        string      `json:"key"`
	Type       string      `json:"type"`
	Objectives []objective `json:"objectives"`
}

const (
	inactive byte = iota
	active
	succeeded
	failed
)

type entry struct {
	path  string
	state byte
	stamp int64
}

type delivery struct{ stops [3]int }

func parcelQuests(ds []delivery) []quest {
	qs := make([]quest, len(ds))
	for i := range ds {
		id := fmt.Sprintf("parcel_%d", i+1)
		qs[i] = quest{ID: id, Key: id + ".title", Type: "delivery", Objectives: []objective{
			{ID: "collect", Key: id + ".collect"},
			{ID: "deliver", Key: id + ".deliver"},
			{ID: "receipt", Key: id + ".receipt", Optional: true},
		}}
	}
	qs[0].Type = "main"
	qs[1].Objectives[1].Total = 3
	return qs
}

var lamplighter = quest{ID: "lamplighter", Key: "mod.lamplighter.title", Type: "side", Objectives: []objective{
	{ID: "light", Key: "mod.lamplighter.light"},
}}

func questPaths(qs ...quest) []string {
	var out []string
	for _, q := range qs {
		out = append(out, q.ID)
		for _, o := range q.Objectives {
			out = append(out, q.ID+"/"+o.ID)
		}
	}
	return out
}
