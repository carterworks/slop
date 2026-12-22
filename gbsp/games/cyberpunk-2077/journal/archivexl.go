package journal

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"gbsp/games/cyberpunk-2077/archive"
)

// Far above any real mod's .xl, which is a few lines: the limits only stop an
// untrusted file from making the build read the same large journal endlessly.
const (
	maxXLSize    = 1 << 20
	maxXLEntries = 10000
)

// xlFiles returns the ArchiveXL .xl files that sit beside mod archives.
func xlFiles(install string) ([]string, error) {
	dir := filepath.Join(install, "archive", "pc", "mod")
	entries, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return nil, nil
	}
	var files []string
	for _, e := range entries {
		if e.Type().IsRegular() && strings.EqualFold(filepath.Ext(e.Name()), ".xl") {
			files = append(files, filepath.Join(dir, e.Name()))
		}
	}
	return files, err
}

// readXL returns, from ArchiveXL .xl files, the journal resources mods add
// and their onscreens tables for lang. It reads only the YAML shapes those
// keys take, with or without trailing comments, and indented by spaces or
// tabs:
//
//	journal:
//	  - mod\quests\my.journal
//	journal: [mod\quests\my.journal, mod\quests\other.journal]
//	localization:
//	  onscreens:
//	    en-us: mod\localization\en-us.json
func readXL(files []string, lang string) (journals, onscreens []string, skipped []Skipped) {
	seen := map[uint64]bool{}
	for _, file := range files {
		raw, err := readLimited(file)
		if err != nil {
			skipped = append(skipped, Skipped{file, err.Error()})
			continue
		}
		truncated := false
		type level struct {
			indent int
			key    string
		}
		var stack []level
		add := func(path, value string) {
			if path != "journal" && path != "localization/onscreens/"+lang || value == "" || seen[archive.Hash(value)] {
				return
			}
			if len(seen) >= maxXLEntries {
				truncated = true
				return
			}
			seen[archive.Hash(value)] = true
			if path == "journal" {
				journals = append(journals, value)
			} else {
				onscreens = append(onscreens, value)
			}
		}
		keyPath := func() string {
			keys := make([]string, len(stack))
			for i, l := range stack {
				keys[i] = l.key
			}
			return strings.Join(keys, "/")
		}
		for _, line := range strings.Split(strings.TrimPrefix(string(raw), "\xef\xbb\xbf"), "\n") {
			content := strings.TrimSpace(line)
			if content == "" || strings.HasPrefix(content, "#") {
				continue
			}
			indent := len(line) - len(strings.TrimLeft(line, " \t"))
			if item, ok := strings.CutPrefix(content, "- "); ok {
				for len(stack) > 0 && stack[len(stack)-1].indent > indent {
					stack = stack[:len(stack)-1]
				}
				add(keyPath(), scalar(item))
				continue
			}
			key, value, ok := strings.Cut(content, ":")
			if !ok {
				continue
			}
			for len(stack) > 0 && stack[len(stack)-1].indent >= indent {
				stack = stack[:len(stack)-1]
			}
			stack = append(stack, level{indent, strings.TrimSpace(key)})
			if value = scalar(value); value != "" {
				if list, ok := strings.CutPrefix(value, "["); ok {
					for _, item := range strings.Split(strings.TrimSuffix(list, "]"), ",") {
						add(keyPath(), scalar(item))
					}
				} else {
					add(keyPath(), value)
				}
				stack = stack[:len(stack)-1]
			}
		}
		if truncated {
			skipped = append(skipped, Skipped{file, fmt.Sprintf("more than %d entries; the rest were ignored", maxXLEntries)})
		}
	}
	return journals, onscreens, skipped
}

// scalar returns a YAML scalar without its quotes or trailing comment. A
// comment starts at a "#" after whitespace, so "#" inside a quoted value or
// glued to a word stays.
func scalar(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 0 && (s[0] == '"' || s[0] == '\'') {
		if end := strings.IndexByte(s[1:], s[0]); end >= 0 {
			return s[1 : end+1]
		}
	}
	for i := 1; i < len(s); i++ {
		if s[i] == '#' && (s[i-1] == ' ' || s[i-1] == '\t') {
			s = s[:i]
			break
		}
	}
	if strings.HasPrefix(s, "#") {
		return ""
	}
	return strings.TrimSpace(s)
}

func readLimited(file string) ([]byte, error) {
	f, err := os.Open(file)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, maxXLSize+1))
	if err == nil && len(raw) > maxXLSize {
		err = fmt.Errorf("larger than %d bytes", maxXLSize)
	}
	return raw, err
}
