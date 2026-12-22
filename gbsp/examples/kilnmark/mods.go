package kilnmark

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var values = map[string]func(g *Game) any{
	"playSeconds": func(g *Game) any { return int(g.elapsed / time.Second) },
	"machines":    func(g *Game) any { return g.machinesValue() },
	"rates":       func(g *Game) any { return g.ratesValue() },
	"power": func(g *Game) any {
		return powerValue{round(g.power.capacity, 10), round(g.power.demand, 10), round(g.power.draw, 10)}
	},
	"stock":   func(g *Game) any { return whole(g.stock) },
	"shipped": func(g *Game) any { return g.shippedFile() },
	"stats":   func(g *Game) any { return g.statsFile() },
}

type groupValue struct {
	Count   int     `json:"count"`
	Running float64 `json:"running"`
	Limit   string  `json:"limit,omitempty"`
}

type rateValue struct {
	Made float64 `json:"made"`
	Used float64 `json:"used"`
}

type powerValue struct {
	Capacity float64 `json:"capacity"`
	Demand   float64 `json:"demand"`
	Draw     float64 `json:"draw"`
}

func (g *Game) machinesValue() map[string]groupValue {
	out := map[string]groupValue{}
	for id, n := range g.count {
		if n > 0 {
			out[id] = groupValue{n, round(g.group[id].running, 100), g.group[id].limit}
		}
	}
	return out
}

func (g *Game) ratesValue() map[string]rateValue {
	last := newTally()
	for _, t := range g.seconds {
		add(last, t)
	}
	out := map[string]rateValue{}
	for _, it := range items {
		if r := (rateValue{round(last.made[it.ID], 10), round(last.used[it.ID], 10)}); r != (rateValue{}) {
			out[it.ID] = r
		}
	}
	return out
}

type command struct {
	line int
	verb string
	args []string
}

// runMods runs each mod's main.script, read afresh each second so that a mod placed or removed is
// noticed within one, and logs a mod's outcome only when it changes.
func (g *Game) runMods() error {
	if !g.opt.Mods {
		return nil
	}
	folders, err := os.ReadDir(g.installPath("mods"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	found := map[string]bool{}
	for _, f := range folders {
		if !f.IsDir() {
			continue
		}
		text, err := os.ReadFile(g.installPath("mods", f.Name(), "main.script"))
		if err != nil {
			continue
		}
		found[f.Name()] = true
		outcome := "running"
		if err := g.runScript(f.Name(), string(text)); err != nil {
			outcome = err.Error()
		}
		if err := g.logMod(f.Name(), outcome); err != nil {
			return err
		}
	}
	for _, mod := range sortedKeys(g.modOutcome) {
		if !found[mod] {
			if err := g.logMod(mod, "gone"); err != nil {
				return err
			}
			delete(g.modOutcome, mod)
		}
	}
	return nil
}

func (g *Game) runScript(mod, text string) error {
	var script []command
	for i, line := range strings.Split(text, "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 || strings.HasPrefix(fields[0], "#") {
			continue
		}
		c := command{i + 1, fields[0], fields[1:]}
		if err := c.check(); err != nil {
			return fmt.Errorf("line %d: %w", c.line, err)
		}
		script = append(script, c)
	}
	folder, err := os.OpenRoot(g.installPath("mods", mod))
	if err != nil {
		return err
	}
	defer folder.Close()
	for _, c := range script {
		if err := g.do(folder, c); err != nil {
			return fmt.Errorf("line %d: %w", c.line, err)
		}
	}
	return nil
}

func (c command) check() error {
	switch c.verb {
	case "write":
		if len(c.args) < 2 {
			return errors.New("write wants a file and at least one value")
		}
		for _, v := range c.args[1:] {
			if values[v] == nil {
				return fmt.Errorf("no value %q", v)
			}
		}
		return inside(c.args[0])
	case "rename":
		if len(c.args) != 2 {
			return errors.New("rename wants two files")
		}
		if err := inside(c.args[0]); err != nil {
			return err
		}
		return inside(c.args[1])
	}
	return fmt.Errorf("no command %q", c.verb)
}

func inside(file string) error {
	if !filepath.IsLocal(filepath.FromSlash(file)) {
		return fmt.Errorf("%q is not inside the mod's folder", file)
	}
	return nil
}

// do works through the mod's folder as an os.Root, so that a link in it cannot lead a script out.
func (g *Game) do(folder *os.Root, c command) error {
	from := filepath.FromSlash(c.args[0])
	if c.verb == "rename" {
		if _, err := folder.Stat(from); err != nil {
			return fmt.Errorf("no file %q to rename", c.args[0])
		}
		if err := folder.Rename(from, filepath.FromSlash(c.args[1])); err != nil {
			return fmt.Errorf("cannot rename %q to %q", c.args[0], c.args[1])
		}
		return nil
	}
	out := map[string]any{}
	for _, v := range c.args[1:] {
		out[v] = values[v](g)
	}
	data, err := json.Marshal(out)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if g.tearWrite {
		g.tearWrite = false
		data = data[:len(data)/2]
	}
	if err := errors.Join(folder.MkdirAll(filepath.Dir(from), 0o755), folder.WriteFile(from, data, 0o644), folder.Chtimes(from, g.Now(), g.Now())); err != nil {
		return fmt.Errorf("cannot write %q", c.args[0])
	}
	return nil
}

func (g *Game) logMod(mod, outcome string) error {
	if g.modOutcome[mod] == outcome {
		return nil
	}
	g.modOutcome[mod] = outcome
	path := filepath.Join(g.opt.Profile, "mods.log")
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(f, "%s %s: %s\n", g.Now().Format(time.RFC3339), mod, outcome)
	if err := errors.Join(err, f.Close()); err != nil {
		return err
	}
	return os.Chtimes(path, g.Now(), g.Now())
}
