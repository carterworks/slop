package core

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// SteamLauncher is the launcher SteamFinder names in Folders.Launcher.
const SteamLauncher = "steam"

// SteamFinder finds a game in the Steam libraries under roots by its Steam app ID.
func SteamFinder(roots []string) Finder {
	return Finder{Launcher: SteamLauncher, Find: func(g Game) Folders { return steamFolders(roots, g.Launchers.Steam) }}
}

func steamFolders(roots []string, appID int) Folders {
	if appID == 0 {
		return Folders{}
	}
	id := strconv.Itoa(appID)
	for _, root := range roots {
		data, err := os.ReadFile(filepath.Join(root, "steamapps", "libraryfolders.vdf"))
		if err != nil {
			continue
		}
		for _, library := range vdfValues(string(data), "path") {
			apps := filepath.Join(library, "steamapps")
			manifest, err := os.ReadFile(filepath.Join(apps, "appmanifest_"+id+".acf"))
			if err != nil {
				continue
			}
			dirs := vdfValues(string(manifest), "installdir")
			if len(dirs) == 0 || !isDir(filepath.Join(apps, "common", dirs[0])) {
				continue
			}
			return Folders{
				Install: filepath.Join(apps, "common", dirs[0]),
				Profile: filepath.Join(apps, "compatdata", id, "pfx", "drive_c", "users", "steamuser"),
			}
		}
	}
	return Folders{}
}

// vdfValues returns the value of every `"key" "value"` line in a Valve KeyValues file.
func vdfValues(data, key string) []string {
	var values []string
	for _, line := range strings.Split(data, "\n") {
		parts := strings.Split(line, `"`)
		if len(parts) >= 4 && parts[1] == key {
			values = append(values, strings.ReplaceAll(parts[3], `\\`, `\`))
		}
	}
	return values
}

// SteamLaunchOptions returns the launch options set for the app, one per Steam user on this
// machine that has set any.
func SteamLaunchOptions(roots []string, appID int) []string {
	if appID == 0 {
		return nil
	}
	path := []string{"UserLocalConfigStore", "Software", "Valve", "Steam", "apps", strconv.Itoa(appID), "LaunchOptions"}
	var options []string
	for _, root := range roots {
		users, _ := os.ReadDir(filepath.Join(root, "userdata"))
		for _, user := range users {
			data, err := os.ReadFile(filepath.Join(root, "userdata", user.Name(), "config", "localconfig.vdf"))
			if err != nil {
				continue
			}
			if value := vdfLookup(string(data), path); value != "" {
				options = append(options, value)
			}
		}
	}
	return options
}

// SteamDLLOverrides reports whether the app's Steam launch options make Wine load each of dlls,
// named without ".dll", from the game's folder before its own: an override such as
// WINEDLLOVERRIDES="winmm,version=n,b" %command%. On a goos other than Linux the game runs
// without Wine, so it needs no override. Only Steam keeps launch options where GBSP can read them,
// so a game found any other way is not checked. Nor is one for which some Steam users on this
// machine set the override and others set other options, since which of them plays is not known.
//
// Steam on Linux puts its own command line in place of %command% and has a POSIX shell run the
// result: Valve's documentation does not say so, but community write-ups do, and options chained
// with ";" are reported to work. So an assignment reaches the game only in a single command,
// before its first word or after an env that takes no options. A mention of the variable anywhere
// else is not checked, a rule that also holds if Steam splits the words itself.
//
// It does not go by the Proton prefix, which is missing until the game's first launch, so an
// override set there with winecfg or protontricks reads as not met although the game loads the
// DLL. A caller's help should name the launch option as what GBSP checks, so that such a player
// knows setting it as well is harmless.
func SteamDLLOverrides(goos string, f Folders, steamRoots []string, appID int, dlls ...string) NeedState {
	switch {
	case goos != "linux":
		return Met
	case f.Launcher != SteamLauncher:
		return NotChecked
	}
	seen := map[NeedState]bool{}
	for _, options := range SteamLaunchOptions(steamRoots, appID) {
		seen[overridesNativeFirst(options, dlls)] = true
	}
	switch {
	case seen[NotChecked] || seen[Met] && seen[NotMet]:
		return NotChecked
	case seen[Met]:
		return Met
	}
	return NotMet
}

// overridesNativeFirst reads the environment the game starts with. Without %command% Steam passes
// the options to the game as arguments. The last WINEDLLOVERRIDES assigned is the one set, and
// Wine keeps the last override of each DLL in it.
func overridesNativeFirst(options string, dlls []string) NeedState {
	const name = "WINEDLLOVERRIDES"
	if !strings.Contains(options, "%command%") || !strings.Contains(options, name) {
		return NotMet
	}
	words, compound := shellWords(options)
	if compound {
		return NotChecked
	}
	value, set, expands := "", false, false
	afterEnv := false
	i := 0
	for ; i < len(words); i++ {
		w := words[i]
		if w.text == "env" {
			afterEnv = true
			continue
		}
		if w.nameEnd < 0 || !validName(w.text[:w.nameEnd]) {
			break
		}
		if v, ok := strings.CutPrefix(w.text, name+"="); ok {
			value, set, expands = v, true, w.expands
		}
	}
	rest := words[i:]
	switch {
	case afterEnv && len(rest) > 0 && strings.HasPrefix(rest[0].text, "-"):
		return NotChecked
	case len(rest) == 0:
		return NotChecked
	case rest[0].text != "%command%" && slices.ContainsFunc(rest, func(w shellWord) bool { return strings.Contains(w.text, name) }):
		return NotChecked
	case !set:
		return NotMet
	case expands:
		return NotChecked
	}
	nativeFirst := map[string]bool{}
	for _, override := range strings.Split(value, ";") {
		names, mode, _ := strings.Cut(override, "=")
		for _, name := range strings.Split(names, ",") {
			nativeFirst[strings.ToLower(strings.TrimSpace(name))] = strings.HasPrefix(strings.ToLower(strings.TrimSpace(mode)), "n")
		}
	}
	for _, dll := range dlls {
		if !nativeFirst[strings.ToLower(dll)] {
			return NotMet
		}
	}
	return Met
}

func validName(s string) bool {
	for i, r := range s {
		if r != '_' && !('a' <= r && r <= 'z' || 'A' <= r && r <= 'Z' || i > 0 && '0' <= r && r <= '9') {
			return false
		}
	}
	return s != ""
}

// A shellWord is one word as a POSIX shell reads it, with its quotes removed. nameEnd is where
// its first "=" is when nothing before it was quoted or escaped, which makes the word an
// assignment if what precedes is a name, and -1 otherwise. expands is set when the word holds a
// $ or ` that the shell would expand, so its value is not known.
type shellWord struct {
	text    string
	nameEnd int
	expands bool
}

// shellWords splits s into words as a POSIX shell does. compound is set when s holds an operator
// that makes it more than one simple command, or redirects one, which this does not follow.
func shellWords(s string) (words []shellWord, compound bool) {
	var word strings.Builder
	w := shellWord{nameEnd: -1}
	inWord, literal := false, true
	end := func() {
		if inWord {
			w.text = word.String()
			words = append(words, w)
		}
		word.Reset()
		w, inWord, literal = shellWord{nameEnd: -1}, false, true
	}
	var quote byte
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case quote == '\'' && c == '\'', quote == '"' && c == '"':
			quote = 0
		case quote == '\'':
			word.WriteByte(c)
		case c == '\\' && i+1 < len(s) && (quote == 0 || strings.IndexByte("$`\"\\\n", s[i+1]) >= 0):
			i++
			word.WriteByte(s[i])
			inWord, literal = true, false
		case c == '$' || c == '`':
			word.WriteByte(c)
			w.expands, inWord = true, true
		case quote == '"':
			word.WriteByte(c)
		case c == '"' || c == '\'':
			quote, inWord, literal = c, true, false
		case c == ' ' || c == '\t':
			end()
		case strings.IndexByte(";&|()<>\n", c) >= 0:
			end()
			compound = true
		default:
			if c == '=' && literal && w.nameEnd < 0 {
				w.nameEnd = word.Len()
			}
			word.WriteByte(c)
			inWord = true
		}
	}
	end()
	return words, compound
}

// vdfLookup returns the value at the key path in a Valve KeyValues file, comparing keys
// without regard to case because Steam versions differ in how they capitalise them.
func vdfLookup(data string, path []string) string {
	var sections []string
	var key string
	haveKey := false
	for i := 0; i < len(data); i++ {
		switch {
		case data[i] == '{':
			sections = append(sections, key)
			haveKey = false
		case data[i] == '}':
			if len(sections) > 0 {
				sections = sections[:len(sections)-1]
			}
			haveKey = false
		case strings.HasPrefix(data[i:], "//"):
			if end := strings.IndexByte(data[i:], '\n'); end >= 0 {
				i += end
			} else {
				i = len(data)
			}
		case data[i] == '"':
			s, n := vdfString(data[i+1:])
			i += n
			if !haveKey {
				key, haveKey = s, true
				continue
			}
			if keyPathIs(sections, key, path) {
				return s
			}
			haveKey = false
		}
	}
	return ""
}

func keyPathIs(sections []string, key string, path []string) bool {
	if len(sections)+1 != len(path) || !strings.EqualFold(key, path[len(sections)]) {
		return false
	}
	for i, section := range sections {
		if !strings.EqualFold(section, path[i]) {
			return false
		}
	}
	return true
}

// vdfString reads a quoted string whose opening quote has been consumed and returns it
// unescaped with the number of bytes read, closing quote included.
func vdfString(data string) (string, int) {
	var s strings.Builder
	for i := 0; i < len(data); i++ {
		switch c := data[i]; {
		case c == '"':
			return s.String(), i + 1
		case c == '\\' && i+1 < len(data) && (data[i+1] == '"' || data[i+1] == '\\'):
			i++
			s.WriteByte(data[i])
		default:
			s.WriteByte(c)
		}
	}
	return s.String(), len(data)
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}
