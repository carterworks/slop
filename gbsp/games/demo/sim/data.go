package sim

import (
	"encoding/json"
	"fmt"
	"path/filepath"
)

type phrases struct{ title, collect, deliver, receipt, lampTitle, lampLight string }

var texts = map[string]phrases{
	"en-us": {"Parcel %d: %s", "Collect the parcel at %s", "Take it to %s", "Bring the signed receipt to %s",
		"Light the Harbour Lamps", "Light the lamp at the Fishmarket"},
	"de-de": {"Paket %d: %s", "Hole das Paket bei %s ab", "Bringe es zu %s", "Bringe die Quittung zu %s",
		"Zuende die Hafenlaternen an", "Zuende die Laterne am Fischmarkt an"},
}

const brokenMod = `{"name": "Gull Feeder", "version": "0.2", "quests": [{"id": "gulls", "key": "mod.gulls.ti`

func (g *Game) localisation(lang string) map[string]string {
	p := texts[lang]
	out := map[string]string{}
	for i, d := range g.deliveries {
		id := fmt.Sprintf("parcel_%d", i+1)
		out[id+".title"] = fmt.Sprintf(p.title, i+1, places[d.stops[1]].Name)
		out[id+".collect"] = fmt.Sprintf(p.collect, places[d.stops[0]].Name)
		out[id+".deliver"] = fmt.Sprintf(p.deliver, places[d.stops[1]].Name)
		out[id+".receipt"] = fmt.Sprintf(p.receipt, places[d.stops[2]].Name)
	}
	return out
}

func (g *Game) writeData() error {
	data := filepath.Join(g.opt.Install, "data")
	files := map[string]any{
		filepath.Join(data, "journal.json"): map[string]any{"quests": g.quests},
		filepath.Join(filepath.Dir(g.opt.Saves), "user_settings.json"): map[string]any{
			"language": g.opt.Language, "masterVolume": 70, "customSettings": g.opt.CustomSettings,
		},
	}
	mod := map[string]any{"name": "Lamplighter", "version": "1.0.0", "quests": []quest{lamplighter}, "localization": map[string]any{}}
	for lang, p := range texts {
		files[filepath.Join(data, "localization", lang+".json")] = map[string]any{"language": lang, "entries": g.localisation(lang)}
		mod["localization"].(map[string]any)[lang] = map[string]string{
			"mod.lamplighter.title": p.lampTitle, "mod.lamplighter.light": p.lampLight,
		}
	}
	files[filepath.Join(g.opt.Install, "mods", "lamplighter.mod.json")] = mod
	for path, v := range files {
		b, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return err
		}
		if err := g.put(path, append(b, '\n')); err != nil {
			return err
		}
	}
	if g.opt.BrokenMod {
		return g.put(filepath.Join(g.opt.Install, "mods", "broken.mod.json"), []byte(brokenMod))
	}
	return nil
}
