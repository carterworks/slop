package perks

import (
	"fmt"
	"strconv"
	"strings"

	"gbsp/games/cyberpunk-2077/journal"
)

// describe turns a description as the game stores it into the plain text it shows: markup
// removed, a key the player presses named by its action, and placeholders filled with v.
func describe(t journal.Text, v values) (journal.Text, error) {
	var err error
	if t.Female, err = plain(t.Female, v); err != nil {
		return journal.Text{}, err
	}
	if t.Male, err = plain(t.Male, v); err != nil {
		return journal.Text{}, err
	}
	return t, nil
}

func plain(s string, v values) (string, error) {
	var b strings.Builder
	for s != "" {
		i := strings.IndexAny(s, "<{\\")
		if i < 0 {
			b.WriteString(s)
			break
		}
		b.WriteString(s[:i])
		s = s[i:]
		switch s[0] {
		case '\\':
			if strings.HasPrefix(s, `\n`) {
				b.WriteByte('\n')
				s = s[2:]
				continue
			}
			b.WriteByte('\\')
			s = s[1:]
		case '<':
			end := strings.IndexByte(s, '>')
			if end < 0 {
				b.WriteString(s)
				return b.String(), nil
			}
			if tag := s[1:end]; strings.HasPrefix(tag, "Input ") {
				b.WriteString("[" + attribute(tag, "actionName") + "]")
			}
			s = s[end+1:]
		case '{':
			end := strings.IndexByte(s, '}')
			if end < 0 {
				return "", fmt.Errorf("unclosed placeholder in %q", s)
			}
			value, err := fill(s[1:end], v)
			if err != nil {
				return "", err
			}
			b.WriteString(value)
			s = s[end+1:]
		}
	}
	return b.String(), nil
}

func attribute(tag, name string) string {
	_, rest, ok := strings.Cut(tag, " "+name+`="`)
	if !ok {
		return ""
	}
	value, _, _ := strings.Cut(rest, `"`)
	return value
}

func fill(placeholder string, v values) (string, error) {
	kind, index, ok := strings.Cut(placeholder, "_")
	i, err := strconv.Atoi(index)
	switch {
	case !ok || err != nil || i < 0:
	case kind == "float" && i < len(v.floats):
		return strconv.FormatFloat(float64(v.floats[i]), 'f', -1, 32), nil
	case kind == "int" && i < len(v.ints):
		return strconv.Itoa(int(v.ints[i])), nil
	}
	return "", fmt.Errorf("no value for {%s}", placeholder)
}
