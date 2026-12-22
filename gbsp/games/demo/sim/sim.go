package sim

import (
	"context"
	"fmt"
	"math"
	"math/rand"
	"time"
)

type Options struct {
	Install   string
	Saves     string
	Seed      int64
	Start     time.Time // zero means the wall clock, which makes the output time-dependent
	BrokenMod bool
	Language  string // the player's language in the user settings, default "en-us"
	// CustomSettings is the player's switch in the user settings for honouring a settings file
	// in the install folder.
	CustomSettings bool
}

type Game struct {
	opt     Options
	rng     *rand.Rand
	start   time.Time
	elapsed time.Duration
	pending time.Duration
	closed  bool

	courier, wanderer walker
	ferryPhase        float64
	found             int

	deliveries []delivery
	quests     []quest
	entries    []entry
	index      map[string]int
	current    int
	stop       int

	tearState, crashSave        bool
	playthrough, oldPlaythrough string

	mapInfo *mapInfo
	renders int

	autosaveEvery int
}

const (
	courierSpeed  = 6.0
	wandererSpeed = 2.5
	parcelCount   = 6
	lamplighterAt = 3 * time.Minute
	maxBehind     = time.Minute
)

func New(opt Options) (*Game, error) {
	if opt.Start.IsZero() {
		opt.Start = time.Now()
	}
	g := &Game{opt: opt, rng: rand.New(rand.NewSource(opt.Seed)), start: opt.Start}
	g.courier = newWalker(0, courierSpeed)
	g.wanderer = newWalker(g.rng.Intn(len(places)), wandererSpeed)
	g.ferryPhase = g.rng.Float64() * 2 * math.Pi
	g.found = 1
	g.playthrough = fmt.Sprintf("%08x", g.rng.Uint32())
	g.oldPlaythrough = fmt.Sprintf("%08x", g.rng.Uint32())

	prev := 0
	for range parcelCount {
		var d delivery
		for i := range d.stops {
			for d.stops[i] = g.rng.Intn(len(places)); d.stops[i] == prev; d.stops[i] = g.rng.Intn(len(places)) {
			}
			prev = d.stops[i]
		}
		g.deliveries = append(g.deliveries, d)
	}
	g.quests = parcelQuests(g.deliveries)
	g.index = map[string]int{}
	for _, p := range questPaths(append(g.quests, lamplighter)...) {
		g.index[p] = len(g.entries)
		g.entries = append(g.entries, entry{path: p})
	}
	g.set("parcel_1", active)
	g.set("parcel_1/collect", active)
	g.courier.route = routeTo(0, g.deliveries[0].stops[0])
	g.restoreMap()
	g.autosaveEvery = g.readAutosavePeriod()
	if opt.Language == "" {
		g.opt.Language = "en-us"
	}
	for _, write := range []func() error{g.writeData, g.writeOldRun} {
		if err := write(); err != nil {
			return nil, err
		}
	}
	return g, g.writePlaces()
}

func (g *Game) Now() time.Time { return g.start.Add(g.elapsed) }

func (g *Game) set(path string, state byte) {
	e := &g.entries[g.index[path]]
	e.state, e.stamp = state, g.Now().Unix()
}

// Step writes the live state once, at its end: a file rewritten for each second played would cost a
// disk flush each on ext4, for copies nobody could read.
func (g *Game) Step(d time.Duration) error {
	played := false
	for g.pending += d; !g.closed && g.pending >= time.Second; g.pending -= time.Second {
		played = true
		g.elapsed += time.Second
		g.courier.advance(1, g.arrive)
		g.wanderer.advance(1, func(int) {})
		if g.elapsed == lamplighterAt {
			g.set("lamplighter", active)
			g.set("lamplighter/light", active)
		}
		if len(g.wanderer.route) == 0 {
			ns := neighbours[g.wanderer.at]
			g.wanderer.route = []int{ns[g.rng.Intn(len(ns))]}
		}
		if err := g.renderIfDue(); err != nil {
			return err
		}
		if err := g.saveIfDue(); err != nil {
			return err
		}
	}
	if !played {
		return nil
	}
	return g.writeState()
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
			// A long gap between ticks, such as the machine sleeping, is played only in part: the
			// simulation must not spend minutes writing saves for a stretch nobody watched.
			behind := min(time.Duration(float64(now.Sub(last))*speed), maxBehind)
			last = now
			for ; behind > 0 && ctx.Err() == nil; behind -= time.Second {
				if err := g.Step(min(behind, time.Second)); err != nil {
					return err
				}
			}
		}
	}
}

func (g *Game) arrive(p int) {
	g.found |= 1 << p
	if g.current >= len(g.deliveries) || p != g.deliveries[g.current].stops[g.stop] {
		return
	}
	q := g.quests[g.current]
	g.set(q.ID+"/"+q.Objectives[g.stop].ID, succeeded)
	if g.stop++; g.stop == len(q.Objectives) {
		g.set(q.ID, succeeded)
		g.current++
		g.stop = 0
		if g.current == len(g.deliveries) {
			return
		}
		next := g.quests[g.current]
		g.set(next.ID, active)
	}
	q = g.quests[g.current]
	g.set(q.ID+"/"+q.Objectives[g.stop].ID, active)
	g.courier.route = routeTo(p, g.deliveries[g.current].stops[g.stop])
}
