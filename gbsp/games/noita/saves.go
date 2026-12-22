package noita

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"
)

// savesPath is the game's folder under the profile folder.
const savesPath = "AppData/LocalLow/Nolla_Games_Noita"

// maxSaveFile bounds what is read of one file in the saves, which are a few kilobytes.
const maxSaveFile = 4 << 20

func readSaveFile(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxSaveFile+1))
	if err == nil && len(data) > maxSaveFile {
		err = fmt.Errorf("%s is too large", filepath.Base(path))
	}
	return data, err
}

// rootAttrs returns the attributes of an XML document's first element, and its name.
func rootAttrs(data []byte) (string, map[string]string, error) {
	d := xml.NewDecoder(bytes.NewReader(data))
	for {
		tok, err := d.Token()
		if err != nil {
			return "", nil, err
		}
		if start, ok := tok.(xml.StartElement); ok {
			attrs := map[string]string{}
			for _, a := range start.Attr {
				attrs[a.Name.Local] = a.Value
			}
			return start.Name.Local, attrs, nil
		}
	}
}

// language is the code of the language the game is set to, from its settings; "en" when they
// cannot be read, as on a first start.
func language(profile string) string {
	data, err := readSaveFile(filepath.Join(profile, filepath.FromSlash(savesPath), "save_shared", "config.xml"))
	if err != nil {
		return "en"
	}
	_, attrs, err := rootAttrs(data)
	if err != nil || attrs["language"] == "" {
		return "en"
	}
	return attrs["language"]
}

// flags lists the persistent flags the game has set, which record what the player has
// discovered: one empty file each, named for the flag in lowercase. It returns the time of the
// newest.
func flags(save string) (map[string]bool, time.Time, error) {
	entries, err := os.ReadDir(filepath.Join(save, "persistent", "flags"))
	if errors.Is(err, os.ErrNotExist) {
		return map[string]bool{}, time.Time{}, nil
	}
	if err != nil {
		return nil, time.Time{}, err
	}
	set := map[string]bool{}
	var newest time.Time
	for _, e := range entries {
		if !e.Type().IsRegular() {
			continue
		}
		set[e.Name()] = true
		if info, err := e.Info(); err == nil && info.ModTime().After(newest) {
			newest = info.ModTime()
		}
	}
	return set, newest, nil
}
