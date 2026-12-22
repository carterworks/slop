package journal

import (
	"fmt"
	"reflect"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/archive"
)

// Text is a localisation string as shown to a female V and, when it differs, to a male V.
type Text struct{ Female, Male string }

var resolvedShape = core.ShapeOf(reflect.TypeFor[map[string]Text]())

// Resolve returns the text of each "LocKey#N" key in keys that an onscreens table holds. Keys
// that none holds, and keys of any other form, are left out.
//
// The game's whole string table is tens of megabytes, while a player's saves name a few dozen
// places, so the cache under the user cache directory holds only what each key asked for so far
// resolved to, or that it did not. The archives are read again, and then only their onscreens
// tables, for a key not asked for before or once an archive changes.
func Resolve(install, lang string, keys []string) (map[string]Text, error) {
	if !validLanguage(lang) {
		return nil, fmt.Errorf("journal: invalid language %q", lang)
	}
	key, err := cacheKey(install, lang, resolvedShape)
	if err != nil {
		return nil, err
	}
	file, err := CacheFile("texts-" + lang + ".gob")
	if err != nil {
		return nil, err
	}
	var known map[string]Text
	if !core.ReadCache(file, key, &known) {
		known = map[string]Text{}
	}
	var missing []string
	for _, k := range keys {
		if _, ok := known[k]; !ok {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		tx, err := readTexts(install, lang)
		if err != nil {
			return nil, err
		}
		for _, k := range missing {
			known[k] = tx.byLocKey(k)
		}
		// A failed write costs only a read of the archives on the next call.
		_ = core.WriteCache(file, key, known)
	}
	out := map[string]Text{}
	for _, k := range keys {
		if t := known[k]; t.Female != "" {
			out[k] = t
		}
	}
	return out, nil
}

func readTexts(install, lang string) (*texts, error) {
	in, err := archive.OpenInstall(install)
	if err != nil {
		return nil, err
	}
	defer in.Close()
	xl, err := xlFiles(install)
	if err != nil {
		return nil, err
	}
	_, modOnscreens, _ := readXL(xl, lang)
	r := resources{in: in}
	return r.texts(modOnscreens, lang)
}

func (t *texts) byLocKey(s string) Text {
	key, ok := LocKey(s)
	if !ok {
		return Text{}
	}
	tx := t.byKey[key]
	if tx.male == tx.female {
		tx.male = ""
	}
	return Text{tx.female, tx.male}
}
