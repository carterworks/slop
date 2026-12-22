package subtitle

import (
	"io"
	"strings"
)

// defaultASSFields is the standard Events field order used when no Format line
// is present.
var defaultASSFields = []string{
	"layer", "start", "end", "style", "name",
	"marginl", "marginr", "marginv", "effect", "text",
}

// assEscapeReplacer converts ASS inline escapes: \N and \n are line breaks,
// \h is a non-breaking space.
var assEscapeReplacer = strings.NewReplacer(`\N`, "\n", `\n`, "\n", `\h`, " ")

// ParseASS parses Advanced SubStation Alpha (.ass) and SubStation Alpha (.ssa)
// content into cues. Malformed lines are ignored, and an error is returned
// only when no valid cue was found.
func ParseASS(r io.Reader) ([]Cue, error) {
	data, err := readAll(r)
	if err != nil {
		return nil, err
	}
	inEvents := false
	var fields []string
	var cues []Cue
	for _, raw := range splitLines(data) {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, ";") {
			continue
		}
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			inEvents = strings.EqualFold(strings.TrimSpace(line[1:len(line)-1]), "Events")
			continue
		}
		if !inEvents {
			continue
		}
		key, value, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(key)) {
		case "format":
			fields = splitASSFields(value)
		case "dialogue":
			if len(fields) == 0 {
				fields = defaultASSFields
			}
			if cue, ok := parseASSDialogue(value, fields, len(cues)); ok {
				cues = append(cues, cue)
			}
		}
	}
	if len(cues) == 0 {
		return nil, noCuesError("ass")
	}
	return cues, nil
}

// splitASSFields lowercases and trims the comma-separated Format field names.
func splitASSFields(value string) []string {
	parts := strings.Split(value, ",")
	fields := make([]string, 0, len(parts))
	for _, part := range parts {
		fields = append(fields, strings.ToLower(strings.TrimSpace(part)))
	}
	return fields
}

// parseASSDialogue splits a Dialogue line value using the Format field order.
// The split is limited to the number of format fields so commas in the
// trailing Text field are preserved.
func parseASSDialogue(value string, fields []string, ord int) (Cue, bool) {
	n := len(fields)
	if n == 0 {
		return Cue{}, false
	}
	parts := strings.SplitN(value, ",", n)
	if len(parts) < n {
		return Cue{}, false
	}
	startIdx, endIdx := -1, -1
	for i, field := range fields {
		switch field {
		case "start":
			startIdx = i
		case "end":
			endIdx = i
		}
	}
	if startIdx < 0 || endIdx < 0 {
		return Cue{}, false
	}
	start, ok := parseASSTime(parts[startIdx])
	if !ok {
		return Cue{}, false
	}
	end, ok := parseASSTime(parts[endIdx])
	if !ok {
		return Cue{}, false
	}
	text := cleanASSText(parts[n-1])
	if text == "" {
		return Cue{}, false
	}
	return Cue{Ord: ord, StartMS: start, EndMS: clampEnd(start, end), Text: text}, true
}

// cleanASSText strips override blocks and converts inline escapes.
func cleanASSText(s string) string {
	s = assEscapeReplacer.Replace(stripBraces(s))
	return cleanLines(strings.Split(s, "\n"), func(line string) string { return line })
}
