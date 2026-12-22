package journal

import (
	"encoding/binary"
	"errors"
	"strconv"
	"strings"

	"gbsp/games/cyberpunk-2077/cr2w"
)

type text struct{ female, male string }

// texts is the merged onscreens localisation tables, where a journal string
// is looked up by its numeric key or, failing that, its secondary key.
type texts struct {
	byKey       map[uint64]text
	bySecondary map[string]text
}

func newTexts() *texts {
	return &texts{byKey: map[uint64]text{}, bySecondary: map[string]text{}}
}

// read adds an onscreens.json resource's rows, keeping rows already read for
// the same key so that earlier tables win. A resource that fails adds none.
func (t *texts) read(data []byte) error {
	staged := newTexts()
	if err := staged.readRows(data); err != nil {
		return err
	}
	for k, tx := range staged.byKey {
		if _, dup := t.byKey[k]; !dup {
			t.byKey[k] = tx
		}
	}
	for k, tx := range staged.bySecondary {
		if _, dup := t.bySecondary[k]; !dup {
			t.bySecondary[k] = tx
		}
	}
	return nil
}

func (t *texts) readRows(data []byte) error {
	f, err := cr2w.Parse(data)
	if err != nil {
		return err
	}
	for _, e := range f.Exports {
		if e.Class != "localizationPersistenceOnScreenEntries" {
			continue
		}
		props, _, err := f.Props(e.Data)
		if err != nil {
			return err
		}
		const minRow = 3
		n, rows, err := cr2w.Array(cr2w.Get(props, "entries"), minRow)
		if err != nil {
			return err
		}
		for range n {
			var row []cr2w.Prop
			if row, rows, err = f.Props(rows); err != nil {
				return err
			}
			if err := t.add(row); err != nil {
				return err
			}
		}
		return nil
	}
	return errors.New("journal: onscreens resource has no entries")
}

func (t *texts) add(row []cr2w.Prop) error {
	var key uint64
	var secondary string
	var tx text
	for _, p := range row {
		var err error
		switch p.Name {
		case "primaryKey":
			if len(p.Value) < 8 {
				return errFormat
			}
			key = binary.LittleEndian.Uint64(p.Value)
		case "secondaryKey":
			secondary, err = cr2w.String(p.Value)
		case "femaleVariant":
			tx.female, err = cr2w.String(p.Value)
		case "maleVariant":
			tx.male, err = cr2w.String(p.Value)
		}
		if err != nil {
			return err
		}
	}
	if _, dup := t.byKey[key]; key != 0 && !dup {
		t.byKey[key] = tx
	}
	if _, dup := t.bySecondary[secondary]; secondary != "" && !dup {
		t.bySecondary[secondary] = tx
	}
	return nil
}

// resolve turns a journal LocalizationString into its text. "LocKey#N" names
// a row by number, and some cooked entries drop the "#"; any other string is
// a secondary key or, when no row has it, the text itself. A numeric key
// missing from every table resolves to "".
func (t *texts) resolve(s string) (female, male string) {
	tx, ok := t.bySecondary[s]
	if key, isKey := LocKey(s); isKey {
		tx, ok = t.byKey[key], true
	}
	if !ok {
		return s, ""
	}
	if tx.male == tx.female {
		tx.male = ""
	}
	return tx.female, tx.male
}

// LocKey returns the number of a "LocKey#N" key, and false for any other text. It takes the
// prefix in any case, as the game does: some of its own tables spell it "Lockey".
func LocKey(s string) (uint64, bool) {
	const prefix = "LocKey"
	if len(s) < len(prefix) || !strings.EqualFold(s[:len(prefix)], prefix) {
		return 0, false
	}
	key, err := strconv.ParseUint(strings.TrimPrefix(s[len(prefix):], "#"), 10, 64)
	return key, err == nil
}
