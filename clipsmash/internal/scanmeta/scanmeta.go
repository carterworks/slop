// Package scanmeta derives display metadata (title, year, show, season,
// episode) from media paths relative to a configured root, and recognizes
// video files and subtitle sidecars in a scanned collection.
package scanmeta

import (
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"clipsmash/internal/lang"
)

// Identity is the display metadata derived from a media file's path.
//
// Kind is echoed from the ParsePath argument. Year, Season and Episode are 0
// when unknown; EpisodeEnd is >0 only for multi-episode files.
type Identity struct {
	Kind         string // "movie"|"tv", echoed from the argument
	Title        string // display title without year/episode
	Year         int    // 0 unknown
	Show         string // TV only
	Season       int    // 0 unknown
	Episode      int    // 0 unknown
	EpisodeEnd   int    // >0 for multi-episode files, else 0
	EpisodeTitle string
}

var (
	videoExtensions = map[string]bool{
		".mkv": true, ".mp4": true, ".m4v": true, ".mov": true,
		".avi": true, ".webm": true, ".ts": true, ".m2ts": true,
		".mpg": true, ".mpeg": true, ".wmv": true, ".flv": true,
		".vob": true, ".iso": true,
	}

	textSubtitleExtensions = map[string]bool{
		".srt": true, ".ass": true, ".ssa": true, ".vtt": true,
	}

	// editionPattern matches edition markers such as
	// "{edition-Director's Cut}" with a hyphen, en dash or em dash.
	editionPattern = regexp.MustCompile(`(?i)\{edition[-–—][^}]*\}`)

	seasonFolderPattern = regexp.MustCompile(`(?i)^(?:season|series)\s*(\d{1,2})$`)
	shortSeasonPattern  = regexp.MustCompile(`(?i)^s(\d{1,2})$`)
	episodePattern      = regexp.MustCompile(`(?i)s(\d{1,3})e(\d{1,3})`)
	episodeContPattern  = regexp.MustCompile(`(?i)^(?:-?e(\d{1,3})|-(\d{1,3}))`)
	xEpisodePattern     = regexp.MustCompile(`(?i)(\d{1,2})x(\d{1,3})`)

	// extrasFolders are Plex-style bonus-content folders. A file below one
	// of these keeps its movie title and appends the cleaned file stem.
	extrasFolders = map[string]bool{
		"featurettes":       true,
		"behind the scenes": true,
		"deleted scenes":    true,
		"interviews":        true,
		"scenes":            true,
		"shorts":            true,
		"trailers":          true,
		"other":             true,
		"extras":            true,
		"bonus":             true,
		"specials":          true,
	}

	// sidecarFlagTokens are filename segments that describe a subtitle
	// disposition rather than a language. "hi" and "cc" mark
	// hearing-impaired captions.
	sidecarFlagTokens = map[string]bool{
		"forced": true, "sdh": true, "hi": true, "cc": true,
		"default": true, "commentary": true,
	}
)

// IsVideoFile reports whether name carries a recognized video extension.
func IsVideoFile(name string) bool {
	return hasExtension(name, videoExtensions)
}

// IsTextSubtitle reports whether name carries a recognized text-subtitle
// extension.
func IsTextSubtitle(name string) bool {
	return hasExtension(name, textSubtitleExtensions)
}

func hasExtension(name string, known map[string]bool) bool {
	ext := strings.ToLower(filepath.Ext(name))
	return ext != "" && known[ext]
}

// SidecarStem returns name without its final extension.
func SidecarStem(name string) string {
	return name[:len(name)-len(filepath.Ext(name))]
}

// SidecarLanguage returns the canonical language code encoded in a subtitle
// filename, or "" when none is present. Segments are examined from the right,
// skipping numeric and disposition-flag segments, so both
// "Movie.28157.eng.srt" and "Movie.en.forced.srt" report English. A trailing
// release token such as "2160p" is not a language and yields "".
func SidecarLanguage(name string) string {
	segments := strings.Split(SidecarStem(name), ".")
	for i := len(segments) - 1; i >= 0; i-- {
		segment := strings.TrimSpace(segments[i])
		if segment == "" || isAllDigits(segment) || sidecarFlagTokens[strings.ToLower(segment)] {
			continue
		}
		return lang.Normalize(segment)
	}
	return ""
}

// SidecarFlags reports common subtitle disposition flags encoded in the
// filename. "hi" and "cc" set sdh because both mark hearing-impaired
// captions.
func SidecarFlags(name string) (forced, sdh, commentary bool) {
	for _, segment := range strings.Split(strings.ToLower(SidecarStem(name)), ".") {
		switch strings.TrimSpace(segment) {
		case "forced":
			forced = true
		case "sdh", "hi", "cc":
			sdh = true
		case "commentary":
			commentary = true
		}
	}
	return forced, sdh, commentary
}

// MatchSidecar reports whether sidecarName belongs to the media file whose
// stem is mediaStem. Matching is case-insensitive: the sidecar stem must
// start with the media stem, and whatever follows (separated by dots) must
// consist solely of language codes or names, integers, or disposition tokens
// such as "sdh" and "forced".
func MatchSidecar(mediaStem, sidecarName string) bool {
	media := strings.ToLower(strings.TrimSpace(mediaStem))
	if media == "" {
		return false
	}
	sidecar := strings.ToLower(strings.TrimSpace(SidecarStem(sidecarName)))
	if sidecar == "" {
		return false
	}
	if sidecar == media {
		return true
	}
	if !strings.HasPrefix(sidecar, media) {
		return false
	}
	rest := strings.TrimSpace(sidecar[len(media):])
	if rest == "" {
		return true
	}
	if !strings.HasPrefix(rest, ".") {
		return false
	}
	for _, segment := range strings.Split(rest[1:], ".") {
		segment = strings.TrimSpace(segment)
		if segment == "" {
			return false
		}
		if isAllDigits(segment) {
			continue
		}
		if lang.Normalize(segment) != "" {
			continue
		}
		switch segment {
		case "sdh", "forced", "hi", "cc", "default", "commentary", "english":
			continue
		}
		return false
	}
	return true
}

// CleanStem converts a file or folder stem into a display title and optional
// year. Edition markers are removed, trailing "(YYYY)" or "[YYYY]" is
// stripped, and when the stem has no literal spaces (release-style names)
// dots and underscores are treated as word separators. Apostrophes and other
// Unicode characters survive untouched.
func CleanStem(stem string) (title string, year int) {
	stem = strings.TrimSpace(stem)
	if stem == "" {
		return "", 0
	}
	stem = editionPattern.ReplaceAllString(stem, " ")
	if !strings.Contains(stem, " ") {
		stem = strings.NewReplacer(".", " ", "_", " ").Replace(stem)
	}
	stem = strings.Join(strings.Fields(stem), " ")
	stem, year = stripTrailingYear(stem)
	stem = strings.Join(strings.Fields(stem), " ")
	// Release-style names often end with a dot before the extension or
	// episode marker; it is not part of the title.
	stem = strings.TrimSuffix(strings.TrimSpace(stem), ".")
	return stem, year
}

// ParsePath derives display metadata from a media file path relative to a
// configured media root. kind is "movie" or "tv" and is echoed into the
// result. Unrecognized layouts degrade to cleaned-stem titles instead of
// failing, and empty input yields a zero identity; ParsePath never panics.
func ParsePath(kind, relPath string) Identity {
	id := Identity{Kind: kind}
	relPath = strings.ReplaceAll(relPath, "\\", "/")
	relPath = strings.Trim(relPath, "/")
	if relPath == "" {
		return id
	}
	rawParts := strings.Split(relPath, "/")
	parts := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		if part = strings.TrimSpace(part); part != "" {
			parts = append(parts, part)
		}
	}
	if len(parts) == 0 {
		return id
	}
	stem := SidecarStem(parts[len(parts)-1])
	dirs := parts[:len(parts)-1]
	if strings.EqualFold(strings.TrimSpace(kind), "tv") {
		parseTV(&id, dirs, stem)
	} else {
		parseMovie(&id, dirs, stem)
	}
	return id
}

// parseTV fills id for a TV path: the first component is the show (year
// stripped), a season folder or episode marker supplies the season, and the
// episode marker supplies episode numbers and the episode title.
func parseTV(id *Identity, dirs []string, stem string) {
	if len(dirs) > 0 {
		// A root may point directly at a season folder ("Season 01") or a
		// show folder; only a non-season first component can be the show
		// name. Otherwise the stem prefix before the episode marker wins.
		if _, isSeason := parseSeasonFolder(dirs[0]); !isSeason {
			id.Show, _ = CleanStem(dirs[0])
		}
	}

	season, hasSeason := 0, false
	for _, dir := range dirs {
		if n, ok := parseSeasonFolder(dir); ok {
			season, hasSeason = n, true
			break
		}
	}

	marker, ok := findEpisodeMarker(stem)
	if !ok {
		if hasSeason {
			id.Season = season
		}
		id.Title, _ = CleanStem(stem)
		return
	}

	id.Season = marker.season
	if hasSeason {
		id.Season = season
	}
	id.Episode = marker.episode
	id.EpisodeEnd = marker.episodeEnd
	id.EpisodeTitle = cleanEpisodeTitle(stem[marker.end:])

	if id.Show != "" {
		id.Title = id.Show
		return
	}
	// Without a show folder, the prefix before the episode marker is the
	// best available show/title.
	prefix, _ := CleanStem(stem[:marker.start])
	if prefix == "" {
		prefix, _ = CleanStem(stem)
	}
	id.Show = prefix
	id.Title = prefix
}

// parseMovie fills id for a movie path: the first component with a trailing
// year is the movie folder; extras and Plex version folders refine the title.
func parseMovie(id *Identity, dirs []string, stem string) {
	movieIdx := -1
	movieTitle := ""
	year := 0
	for i, dir := range dirs {
		if title, y := CleanStem(dir); y > 0 {
			movieTitle, year, movieIdx = title, y, i
			break
		}
	}
	if movieIdx < 0 {
		id.Title, id.Year = CleanStem(stem)
		return
	}

	underPlexVersions := false
	underExtras := false
	for _, dir := range dirs[movieIdx+1:] {
		switch {
		case strings.EqualFold(strings.TrimSpace(dir), "Plex Versions"):
			underPlexVersions = true
		case extrasFolders[strings.ToLower(strings.TrimSpace(dir))]:
			underExtras = true
		}
	}

	id.Year = year
	switch {
	case underPlexVersions:
		// Alternate versions keep the movie title; the version
		// distinction is retained elsewhere.
		id.Title = movieTitle
	case underExtras:
		extraTitle, _ := CleanStem(stem)
		switch {
		case extraTitle == "":
			id.Title = movieTitle
		case movieTitle == "":
			id.Title = extraTitle
		default:
			id.Title = movieTitle + " - " + extraTitle
		}
	default:
		id.Title = movieTitle
	}
}

// episodeMarker describes a located episode marker within a stem.
type episodeMarker struct {
	start      int
	end        int
	season     int
	episode    int
	episodeEnd int
}

// findEpisodeMarker locates the first "S01E02" or "1x02" marker in stem.
// Multi-episode continuations ("S01E02E03", "S01E02-E03", "S01E02E03E04")
// extend the marker and set episodeEnd to the highest episode number.
func findEpisodeMarker(stem string) (episodeMarker, bool) {
	if loc := episodePattern.FindStringSubmatchIndex(stem); loc != nil {
		season, errS := strconv.Atoi(stem[loc[2]:loc[3]])
		episode, errE := strconv.Atoi(stem[loc[4]:loc[5]])
		if errS == nil && errE == nil && season > 0 && episode > 0 {
			end := loc[1]
			episodeEnd := episode
			for {
				m := episodeContPattern.FindStringSubmatch(stem[end:])
				if m == nil {
					break
				}
				digits := m[1]
				if digits == "" {
					digits = m[2]
				}
				n, err := strconv.Atoi(digits)
				if err != nil {
					break
				}
				if n > episodeEnd {
					episodeEnd = n
				}
				end += len(m[0])
			}
			if episodeEnd == episode {
				episodeEnd = 0
			}
			return episodeMarker{
				start:      loc[0],
				end:        end,
				season:     season,
				episode:    episode,
				episodeEnd: episodeEnd,
			}, true
		}
	}

	// "1x02" markers. Boundary checks reject digit runs such as video
	// resolutions ("1920x1080").
	for _, loc := range xEpisodePattern.FindAllStringSubmatchIndex(stem, -1) {
		if loc[0] > 0 && isDigit(stem[loc[0]-1]) {
			continue
		}
		if loc[1] < len(stem) && isDigit(stem[loc[1]]) {
			continue
		}
		season, errS := strconv.Atoi(stem[loc[2]:loc[3]])
		episode, errE := strconv.Atoi(stem[loc[4]:loc[5]])
		if errS != nil || errE != nil || season <= 0 || episode <= 0 {
			continue
		}
		return episodeMarker{
			start:   loc[0],
			end:     loc[1],
			season:  season,
			episode: episode,
		}, true
	}
	return episodeMarker{}, false
}

// parseSeasonFolder recognizes "Season 01", "Season 1", "Series 1" and
// "S01" folder names.
func parseSeasonFolder(name string) (int, bool) {
	name = strings.TrimSpace(name)
	if m := seasonFolderPattern.FindStringSubmatch(name); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			return n, true
		}
	}
	if m := shortSeasonPattern.FindStringSubmatch(name); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			return n, true
		}
	}
	return 0, false
}

// cleanEpisodeTitle cleans the text following an episode marker: edition
// markers and separator characters are dropped, release-style dots and
// underscores become spaces (when there are no literal spaces), and
// whitespace is collapsed.
func cleanEpisodeTitle(s string) string {
	s = editionPattern.ReplaceAllString(s, " ")
	s = strings.Trim(s, " .-_")
	if !strings.Contains(s, " ") {
		s = strings.NewReplacer(".", " ", "_", " ").Replace(s)
	}
	return strings.Join(strings.Fields(s), " ")
}

// stripTrailingYear removes a trailing "(YYYY)" or "[YYYY]" and returns the
// year.
func stripTrailingYear(s string) (string, int) {
	s = strings.TrimSpace(s)
	if len(s) < 6 {
		return s, 0
	}
	var open byte
	switch s[len(s)-1] {
	case ')':
		open = '('
	case ']':
		open = '['
	default:
		return s, 0
	}
	i := strings.LastIndexByte(s, open)
	if i < 0 {
		return s, 0
	}
	digits := s[i+1 : len(s)-1]
	if len(digits) != 4 || !isAllDigits(digits) {
		return s, 0
	}
	year, err := strconv.Atoi(digits)
	if err != nil || year <= 0 {
		return s, 0
	}
	return strings.TrimSpace(s[:i]), year
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if !isDigit(s[i]) {
			return false
		}
	}
	return true
}

func isDigit(b byte) bool {
	return b >= '0' && b <= '9'
}
