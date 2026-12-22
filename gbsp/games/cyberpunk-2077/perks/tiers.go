package perks

import (
	"encoding/binary"
	"errors"
	"strings"

	"gbsp/games/cyberpunk-2077/cr2w"
)

// perkScreen is the widget library of the game's perk screen. Its widgets are the only place the
// game ties a name to each tier: the TweakDB's tier records leave theirs empty.
const perkScreen = `base\gameplay\gui\fullscreen\perks\new_perks.inkwidget`

// tierNameWidget is the perk screen's name for the text that names a tier.
const tierNameWidget = "tier_name"

var errScreen = errors.New("perks: the perk screen is not a widget library in the shape read here")

type widget struct {
	name, text string
	parent     int
}

// tierNameKeys returns the text key of each tier's name on the perk screen, by the tier record's
// name. The screen puts a tier's name under a panel named after the tier: the panel name's last
// word, after an underscore, begins the record's name, case aside. A tier the screen names twice
// differently, or not at all, is left out.
func tierNameKeys(screen []byte, tiers []string) (map[string]string, error) {
	widgets, err := widgetsOf(screen)
	if err != nil {
		return nil, err
	}
	keys, twice := map[string]string{}, map[string]bool{}
	for _, w := range widgets {
		if w.name != tierNameWidget || w.text == "" {
			continue
		}
		tier, ok := tierAbove(w, widgets, tiers)
		if !ok {
			continue
		}
		if k, seen := keys[tier]; seen && k != w.text {
			twice[tier] = true
		}
		keys[tier] = w.text
	}
	for tier := range twice {
		delete(keys, tier)
	}
	return keys, nil
}

// maxDepth bounds the walk up from a tier's name, far above the screen's nesting, so that parents
// in a loop cost little.
const maxDepth = 64

// tierAbove finds the nearest panel above w that is named after exactly one of tiers.
func tierAbove(w widget, widgets []widget, tiers []string) (string, bool) {
	for range maxDepth {
		if w.parent < 0 || w.parent >= len(widgets) {
			return "", false
		}
		w = widgets[w.parent]
		word := strings.ToLower(w.name[strings.LastIndexByte(w.name, '_')+1:])
		var named []string
		for _, t := range tiers {
			if word != "" && strings.HasPrefix(strings.ToLower(t), word) {
				named = append(named, t)
			}
		}
		if len(named) == 1 {
			return named[0], true
		}
	}
	return "", false
}

// widgetsOf reads the widgets of every item of a widget library, each item a CR2W resource of its
// own, as one list whose parents index into it.
func widgetsOf(screen []byte) ([]widget, error) {
	f, err := cr2w.Parse(screen)
	if err != nil {
		return nil, err
	}
	var out []widget
	for _, e := range f.Exports {
		if e.Class != "inkWidgetLibraryResource" {
			continue
		}
		props, _, err := f.Props(e.Data)
		if err != nil {
			return nil, err
		}
		const minItem = 3
		n, items, err := cr2w.Array(cr2w.Get(props, "libraryItems"), minItem)
		if err != nil {
			return nil, err
		}
		for range n {
			var item []cr2w.Prop
			if item, items, err = f.Props(items); err != nil {
				return nil, err
			}
			pkg := cr2w.Get(item, "package")
			if len(pkg) < 4 || int(binary.LittleEndian.Uint32(pkg)) != len(pkg)-4 {
				return nil, errScreen
			}
			got, err := itemWidgets(pkg[4:], len(out))
			if err != nil {
				return nil, err
			}
			out = append(out, got...)
		}
		return out, nil
	}
	return nil, errScreen
}

func itemWidgets(data []byte, offset int) ([]widget, error) {
	f, err := cr2w.Parse(data)
	if err != nil {
		return nil, err
	}
	out := make([]widget, len(f.Exports))
	for i, e := range f.Exports {
		props, _, err := f.Props(e.Data)
		if err != nil {
			return nil, err
		}
		w := widget{parent: -1}
		if v := cr2w.Get(props, "name"); v != nil {
			if w.name, err = f.Name(v); err != nil {
				return nil, err
			}
		}
		if v := cr2w.Get(props, "localizationString"); v != nil {
			if w.text, err = cr2w.LocalizationString(v); err != nil {
				return nil, err
			}
		}
		if h, ok := cr2w.Handle(cr2w.Get(props, "parentWidget")); ok && h < len(f.Exports) {
			w.parent = offset + h
		}
		out[i] = w
	}
	return out, nil
}
