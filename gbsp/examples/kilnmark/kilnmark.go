// Package kilnmark plays Kilnmark, a made-up factory game, writing what FILES.md describes: the
// game's data, its saves and settings, and, while mods are allowed, whatever the scripts in its
// mods folder write.
package kilnmark

import (
	"context"
	"math"
	"os"
	"time"
)

type Options struct {
	Install string
	Profile string
	Start   time.Time // zero means the wall clock, which makes the output time-dependent
	// Mods is the player's setting that lets the game run scripts from its mods folder.
	Mods bool
}

type Game struct {
	opt     Options
	elapsed time.Duration
	pending time.Duration
	closed  bool

	count   map[string]int
	stock   map[string]float64
	shipped map[string]map[string]float64

	group   map[string]groupState
	power   powerState
	seconds []tally // the last 60, oldest first
	minute  tally
	stats   []tally // the last 30 full minutes, oldest first

	autosaves            int
	tearWrite, crashSave bool
	modOutcome           map[string]string
}

type groupState struct {
	running float64
	limit   string
}

type powerState struct {
	capacity, demand, draw float64
}

type tally struct {
	made, used map[string]float64
}

func newTally() tally { return tally{map[string]float64{}, map[string]float64{}} }

const (
	storeSize = 500
	keptStats = 30
	maxBehind = time.Minute
)

func New(opt Options) (*Game, error) {
	if opt.Start.IsZero() {
		opt.Start = time.Now()
	}
	g := &Game{opt: opt, count: map[string]int{}, stock: map[string]float64{}, shipped: map[string]map[string]float64{}, group: map[string]groupState{}, minute: newTally(), modOutcome: map[string]string{}}
	for id, n := range startingStock {
		g.stock[id] = n
	}
	for _, m := range milestones {
		g.shipped[m.ID] = map[string]float64{}
	}
	g.placeDue()
	if err := g.writeData(); err != nil {
		return nil, err
	}
	if err := g.writeSettings(); err != nil {
		return nil, err
	}
	return g, os.MkdirAll(g.installPath("mods"), 0o755)
}

func (g *Game) Now() time.Time { return g.opt.Start.Add(g.elapsed) }

func (g *Game) TearNextWrite()       { g.tearWrite = true }
func (g *Game) CrashDuringNextSave() { g.crashSave = true }
func (g *Game) Close()               { g.closed = true }

func (g *Game) Step(d time.Duration) error {
	for g.pending += d; !g.closed && g.pending >= time.Second; g.pending -= time.Second {
		g.elapsed += time.Second
		g.tick()
		g.placeDue()
		if err := g.write(); err != nil {
			return err
		}
	}
	return nil
}

func (g *Game) Run(ctx context.Context, speed float64) error {
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	last := time.Now()
	for {
		select {
		case <-ctx.Done():
			return nil
		case now := <-tick.C:
			// A long gap, such as the machine sleeping, is played only in part.
			behind := min(time.Duration(float64(now.Sub(last))*speed), maxBehind)
			last = now
			if err := g.Step(behind); err != nil {
				return err
			}
		}
	}
}

func (g *Game) placeDue() {
	for _, b := range build {
		if b.at == g.elapsed {
			g.count[b.machine] += b.count
		}
	}
}

// tick plays one second: the generators, then each machine in data order, then shipping.
func (g *Game) tick() {
	now := newTally()
	g.power = powerState{}
	for _, m := range machines {
		if n := g.count[m.ID]; n > 0 && m.Power > 0 {
			g.power.demand += float64(n) * m.Power
		}
	}
	for _, m := range machines {
		if m.Power < 0 {
			g.run(m, 1, now)
		}
	}
	share := 1.0
	if g.power.demand > g.power.capacity {
		share = g.power.capacity / g.power.demand
	}
	for _, m := range machines {
		if m.Power >= 0 {
			g.run(m, share, now)
		}
	}
	g.ship(now)

	g.seconds = append(g.seconds, now)
	if len(g.seconds) > 60 {
		g.seconds = g.seconds[1:]
	}
	add(g.minute, now)
	if g.elapsed%time.Minute == 0 {
		g.stats = append(g.stats, g.minute)
		if len(g.stats) > keptStats {
			g.stats = g.stats[1:]
		}
		g.minute = newTally()
	}
}

// run runs a group of machines for a second at the largest share of full speed, up to most, that
// its inputs, the store's room and the power allow.
func (g *Game) run(m machine, most float64, now tally) {
	n := float64(g.count[m.ID])
	if n == 0 {
		return
	}
	share, limit := most, ""
	if most < 1 {
		limit = "power"
	}
	for _, id := range sortedKeys(m.Inputs) {
		if need := n * m.Inputs[id] / 60; need*share > g.stock[id] {
			share, limit = g.stock[id]/need, id
		}
	}
	for _, id := range sortedKeys(m.Outputs) {
		if out, room := n*m.Outputs[id]/60, storeSize-g.stock[id]; out*share > room {
			share, limit = max(0, room/out), "full"
		}
	}
	for id, rate := range m.Inputs {
		used := n * rate / 60 * share
		g.stock[id] = max(0, g.stock[id]-used)
		now.used[id] += used
	}
	for id, rate := range m.Outputs {
		made := n * rate / 60 * share
		g.stock[id] += made
		now.made[id] += made
	}
	if m.Power < 0 {
		g.power.capacity += -m.Power * n * share
	} else {
		g.power.draw += m.Power * n * share
	}
	if share >= 1 {
		limit = ""
	}
	g.group[m.ID] = groupState{share, limit}
}

func (g *Game) ship(now tally) {
	for _, m := range milestones {
		if m.Tier > g.openTier() {
			break
		}
		for _, id := range sortedKeys(m.Needs) {
			give := min(g.stock[id], m.Needs[id]-g.shipped[m.ID][id])
			if give <= 0 {
				continue
			}
			g.stock[id] -= give
			g.shipped[m.ID][id] += give
			now.used[id] += give
		}
	}
}

// openTier is the highest open tier: the lowest with a milestone not yet done.
func (g *Game) openTier() int {
	for _, m := range milestones {
		for id, need := range m.Needs {
			if g.shipped[m.ID][id] < need {
				return m.Tier
			}
		}
	}
	return math.MaxInt
}

func add(into, from tally) {
	for id, v := range from.made {
		into.made[id] += v
	}
	for id, v := range from.used {
		into.used[id] += v
	}
}
