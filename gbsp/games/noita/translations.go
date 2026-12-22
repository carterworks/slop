package noita

import (
	"bytes"
	"encoding/csv"
	"errors"
	"io"
	"strings"
)

// translations holds the game's text in one language, by key without the leading "$", falling
// back to English where the language has none, as the game does.
type translations map[string]string

// parseTranslations reads common.csv, whose header row names each column's language code after
// the key column. A row with more or fewer cells than the header fails the whole file, as
// encoding/csv does by default, since its cells could be in the wrong language's column.
func parseTranslations(data []byte, lang string) (translations, error) {
	r := csv.NewReader(bytes.NewReader(data))
	r.ReuseRecord = true
	header, err := r.Read()
	if err != nil {
		return nil, err
	}
	column := func(code string) int {
		for i, h := range header {
			if i > 0 && h == code {
				return i
			}
		}
		return -1
	}
	en, want := column("en"), column(lang)
	if en < 0 {
		return nil, errors.New("common.csv has no English column")
	}
	out := translations{}
	for {
		row, err := r.Read()
		if errors.Is(err, io.EOF) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
		if len(row) == 0 || row[0] == "" {
			continue
		}
		text := ""
		if want >= 0 && want < len(row) {
			text = row[want]
		}
		if text == "" && en < len(row) {
			text = row[en]
		}
		// The file names some keys twice; the game shows the later row, as this does.
		if text != "" {
			out[row[0]] = strings.ReplaceAll(text, `\n`, "\n")
		}
	}
}

// text returns what the game shows for ref, and whether it shows anything: a "$key" reads as
// its translation, and any other text as itself.
func (t translations) text(ref string) (string, bool) {
	key, ok := strings.CutPrefix(ref, "$")
	if !ok {
		return ref, ref != ""
	}
	s, ok := t[key]
	return s, ok
}
