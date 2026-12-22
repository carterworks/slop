package kilnmark

import (
	"encoding/json"
	"time"
)

type item struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

type machine struct {
	ID      string             `json:"id"`
	Name    string             `json:"name"`
	Power   float64            `json:"power"`
	Inputs  map[string]float64 `json:"inputs,omitempty"`
	Outputs map[string]float64 `json:"outputs,omitempty"`
}

type milestone struct {
	ID    string             `json:"id"`
	Name  string             `json:"name"`
	Tier  int                `json:"tier"`
	Needs map[string]float64 `json:"needs"`
}

var items = []item{
	{"clay", "Clay", "raw"},
	{"sand", "Sand", "raw"},
	{"chalk", "Chalk", "raw"},
	{"ore", "Copper ore", "raw"},
	{"peat", "Peat", "raw"},
	{"brick", "Brick", "part"},
	{"glass", "Glass", "part"},
	{"lime", "Lime", "part"},
	{"copper", "Copper", "part"},
	{"wire", "Wire", "part"},
	{"mortar", "Mortar", "product"},
	{"lantern", "Lantern", "product"},
}

type rates = map[string]float64

// Generators come first, so that each second the power they make is known before the machines
// that draw it run.
var machines = []machine{
	{"water-wheel", "Water wheel", -60, nil, nil},
	{"peat-burner", "Peat burner", -150, rates{"peat": 10}, nil},
	{"peat-cutter", "Peat cutter", 5, nil, rates{"peat": 20}},
	{"clay-pit", "Clay pit", 10, nil, rates{"clay": 30}},
	{"sand-pit", "Sand pit", 10, nil, rates{"sand": 40}},
	{"chalk-quarry", "Chalk quarry", 15, nil, rates{"chalk": 20}},
	{"ore-drill", "Ore drill", 20, nil, rates{"ore": 24}},
	{"kiln", "Kiln", 25, rates{"clay": 20}, rates{"brick": 10}},
	{"glassworks", "Glassworks", 40, rates{"sand": 30, "chalk": 5}, rates{"glass": 15}},
	{"lime-kiln", "Lime kiln", 25, rates{"chalk": 20}, rates{"lime": 10}},
	{"smelter", "Smelter", 45, rates{"ore": 24}, rates{"copper": 12}},
	{"wire-mill", "Wire mill", 20, rates{"copper": 12}, rates{"wire": 24}},
	{"mortar-mixer", "Mortar mixer", 15, rates{"lime": 10, "sand": 20}, rates{"mortar": 20}},
	{"lantern-works", "Lantern works", 30, rates{"glass": 6, "wire": 8}, rates{"lantern": 4}},
}

var milestones = []milestone{
	{"guildhall", "Bricks for the guildhall", 1, rates{"brick": 300}},
	{"chapel-windows", "Windows for the chapel", 1, rates{"glass": 120}},
	{"bridge", "Mortar for the bridge", 1, rates{"mortar": 60, "brick": 100}},
	{"quay-lanterns", "Lanterns for the quay", 2, rates{"lantern": 60}},
	{"bell-wire", "Wire for the bell tower", 2, rates{"wire": 200}},
	{"valley-road", "Light the valley road", 3, rates{"lantern": 150, "glass": 200}},
}

// build is the simulated player's plan: at each minute of play, the machines they add.
var build = []struct {
	at      time.Duration
	machine string
	count   int
}{
	{0, "water-wheel", 3}, {0, "peat-burner", 2}, {0, "peat-cutter", 1},
	{0, "clay-pit", 3}, {0, "sand-pit", 2}, {0, "chalk-quarry", 1}, {0, "ore-drill", 1},
	{0, "kiln", 4}, {0, "glassworks", 2}, {0, "lime-kiln", 1}, {0, "smelter", 1},
	{0, "wire-mill", 1}, {0, "mortar-mixer", 1}, {0, "lantern-works", 2},
	{8 * time.Minute, "lantern-works", 2},
	{14 * time.Minute, "chalk-quarry", 1},
	{20 * time.Minute, "water-wheel", 2},
	{26 * time.Minute, "ore-drill", 1}, {26 * time.Minute, "smelter", 1},
}

var startingStock = map[string]float64{"peat": 30}

func (g *Game) writeData() error {
	for name, v := range map[string]any{"items.json": items, "machines.json": machines, "milestones.json": milestones} {
		data, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return err
		}
		if err := g.put(g.installPath("data", name), append(data, '\n')); err != nil {
			return err
		}
	}
	return nil
}
