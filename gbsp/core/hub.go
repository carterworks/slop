// Package core is the part of the hub that knows nothing about any particular game.
package core

import (
	"cmp"
	"errors"
	"fmt"
	"html"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Game is a game plugin's hub side: a declaration, and a reader only when the game's files need
// parsing. It gives core data, not routes: core serves the state files and the reader's documents
// under /<ID>/ (ADR 0006).
type Game struct {
	// ID is the game plugin's URL prefix and config key, e.g. "big-walk" owns /big-walk/: lowercase
	// letters, digits and hyphens.
	ID   string
	Name string
	// Launchers lets the launchers GBSP can read find the game's folders.
	Launchers Launchers
	// Client is the game plugin's embedded client, served unless a client folder replaces it.
	Client fs.FS
	// StateFiles are JSON files that the game's adapter writes and core serves as written. They are
	// the live tier, so a game that declares them declares an Adapter. The zero value means there
	// are none.
	StateFiles StateFiles
	// NewReader builds the game's reader; nil means its files need no parsing. Core calls it once,
	// before it starts serving, so it must return at once and leave slow work, such as reading a
	// game's archives, to the first Read that needs it. A reader reads what the game writes anyway,
	// so its documents are the saves tier.
	NewReader func() Reader
	// Adapter is what GBSP adds to the game so its state reaches the hub; the zero value means the
	// game needs none. The hub refuses to start if it is invalid (see ValidateAdapter), and never
	// places or removes it while serving: only a command run on the gaming PC does.
	Adapter Adapter
	// Tiers says what the game shows a player on each tier it has (ADR 0009). A game has at least
	// one, has a live tier exactly when it declares an Adapter, and a saves tier only with a
	// reader; the hub refuses to start otherwise.
	Tiers Tiers
	// Owner is who keeps this game plugin working: the person to ask when it breaks.
	Owner string
	// Checked is the last time the owner saw the game plugin work with the real game; the zero value
	// means never.
	Checked Checked
	// Simulated says there is no real game: the game exists only as a simulation, as the demo does,
	// so there is nothing to check the game plugin against and Checked is not shown.
	Simulated bool
}

// Tiers are what a game shows on each tier, each in one short sentence for a player, such as
// "Your quests, your character's skills, and a map of where you saved."; "" means the game does
// not have that tier. The README's table "What each game shows" says the same and is kept in step
// by hand.
type Tiers struct {
	// Live is what the game shows with its adapter installed.
	Live string
	// Saves is what it shows with nothing installed, read from what the game writes anyway.
	Saves string
}

func (g Game) validateTiers() error {
	hasAdapter := len(g.Adapter.Files) > 0 || len(g.Adapter.Needs) > 0
	switch {
	case g.Tiers == Tiers{}:
		return fmt.Errorf("game %q declares no tier", g.ID)
	case g.Tiers.Live != "" && !hasAdapter:
		return fmt.Errorf("game %q declares a live tier but no adapter", g.ID)
	case g.Tiers.Live == "" && hasAdapter:
		return fmt.Errorf("game %q declares an adapter but no live tier", g.ID)
	case !hasAdapter && (len(g.StateFiles.Documents) > 0 || g.StateFiles.Tiles != ""):
		return fmt.Errorf("game %q declares state files but no adapter to write them", g.ID)
	case g.Tiers.Saves != "" && g.NewReader == nil:
		return fmt.Errorf("game %q declares a saves tier but no reader to serve it", g.ID)
	}
	return nil
}

// TierLines say what the game shows on each tier, in the words both the home page and gbsp
// adapter use. For a game the player keeps to the saves tier they say so instead of offering
// the adapter.
func (g Game) TierLines(savesOnly bool) []string {
	var lines []string
	switch {
	case g.Tiers.Saves != "":
		lines = append(lines, "With nothing installed: "+g.Tiers.Saves)
	case !savesOnly:
		lines = append(lines, "With nothing installed: nothing until its adapter is installed.")
	}
	switch {
	case !savesOnly:
		if g.Tiers.Live != "" {
			lines = append(lines, "With its adapter: "+g.Tiers.Live)
		}
	case g.Tiers.Saves == "":
		lines = append(lines, "You chose in the config (games."+g.ID+".tier) to keep it to what the game writes, so it shows nothing.")
	default:
		lines = append(lines, "You chose in the config (games."+g.ID+".tier) to keep it to what the game writes.")
	}
	return lines
}

// Checked records one check of a game plugin against the real game.
type Checked struct {
	// Date is the day of the check, as 2006-01-02.
	Date string
	// Build is the game's version or build on that day, in whatever form the game or its launcher
	// shows it, such as "Steam build 12345678".
	Build string
}

// Support tells the player, in one line, when the game plugin was last seen working with the real
// game and who keeps it working, so that one that looks wrong can be told apart from one not
// checked since the game's last update.
func (g Game) Support() string {
	var parts []string
	switch {
	case g.Simulated:
	case g.Checked.Date == "":
		parts = append(parts, "Not checked against the real game yet.")
	default:
		parts = append(parts, "Last checked "+g.Checked.Date+" with "+g.Checked.Build+".")
	}
	if g.Owner != "" {
		parts = append(parts, "Owner: "+g.Owner+".")
	}
	return strings.Join(parts, " ")
}

// Launchers says how each launcher GBSP can read knows this game. The zero value means only the
// config can say where the game is.
type Launchers struct {
	// Steam is the game's Steam app ID.
	Steam int
	// GOG is the game's GOG product id.
	GOG int
}

// Folders are where a game lives on this machine. A folder that could not be found is empty.
//
// Core passes a reader the folders as known at that moment, on every Read and every tile request,
// because the game may be installed, or the drive a launcher keeps it on mounted, after the
// always-on hub starts. Getting them never waits: a lookup runs in the background, at most one at a
// time and at most every ten seconds, and a request gets what the last one found.
//
// A game is found as a whole. The finders are asked in order, and the first to find the install
// folder gives the profile folder too, since that belongs to the copy of the game it found. While
// that install folder is on disk, launchers' records are not read again: the profile folder the
// finder named is used once it exists, and if it named none the game has none. Once the install
// folder is gone, the game was uninstalled or moved, so all the finder said is forgotten and the
// finders are asked again.
//
// A folder set in the config always wins, even when it is not a folder; the log says so once. An
// install folder set to somewhere other than where a finder has the game gets nothing of what the
// finder found: no profile folder and no launcher. On Windows, a game whose profile folder neither
// the config nor a finder gave runs under the player's own.
type Folders struct {
	Install string `json:"install,omitempty"`
	// Profile is the user profile folder the game runs under: the player's own on Windows, and under
	// Proton or Wine the user's folder inside the prefix, such as <prefix>/drive_c/users/steamuser.
	Profile string `json:"profile,omitempty"`
	// Launcher names the launcher whose records found the game at Install; it is "" when none did,
	// including when the config sets Install somewhere else.
	Launcher string `json:"-"`
}

// A Finder reads one launcher's records to find a game's folders.
type Finder struct {
	// Launcher names the launcher, e.g. "steam".
	Launcher string
	// Find returns the folders it can find for g; a folder it cannot find is "". Profile may name a
	// folder not made yet, such as a Proton prefix before the game's first launch, so that the hub
	// can notice it appear without reading the launcher's records again.
	Find func(g Game) Folders
}

// find asks the finders in order and takes the whole answer of the first that finds the install
// folder, since a profile folder belongs with the install it was found beside.
func find(finders []Finder, g Game) Folders {
	for _, f := range finders {
		if found := f.Find(g); found.Install != "" {
			found.Launcher = f.Launcher
			return found
		}
	}
	return Folders{}
}

// combine lets each folder set in the config win over the one a finder found, and takes a found
// profile folder only once it exists. What a finder found describes the copy of the game it found,
// so an install folder set in the config to somewhere else gets none of it.
func combine(override, found Folders) Folders {
	if override.Install != "" && !sameFolder(override.Install, found.Install) {
		found = Folders{}
	}
	f := Folders{Install: cmp.Or(override.Install, found.Install), Profile: override.Profile, Launcher: found.Launcher}
	if f.Profile == "" && isDir(found.Profile) {
		f.Profile = found.Profile
	}
	return withOwnProfile(runtime.GOOS, f)
}

// sameFolder also holds for two spellings of one folder: through a link, or on Windows in another
// letter case.
func sameFolder(a, b string) bool {
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	ai, errA := os.Stat(a)
	bi, errB := os.Stat(b)
	return errA == nil && errB == nil && os.SameFile(ai, bi)
}

// FindFolders looks for g's folders once, for a caller that needs the answer now rather than the
// hub's lookup that keeps looking: a folder set in override wins, and finders give the others.
func (g Game) FindFolders(override Folders, finders []Finder) Folders {
	return combine(override, find(finders, g))
}

type Hub struct {
	Games   []Game
	Outside []Outside
	// Folders are manual overrides by game ID; a non-empty field wins over what Finders find.
	Folders map[string]Folders
	// SavesOnly holds the IDs of the games the player keeps to the saves tier: core serves each
	// state file's Default and no tiles of theirs, whatever their adapter left in the game's folders.
	SavesOnly map[string]bool
	// ClientDirs serve a game's client from disk by game ID, for client development.
	ClientDirs map[string]string
	// Finders are asked in order for a folder the config does not set.
	Finders []Finder
}

// listing is one entry of the home page. A game plugin outside this repo has no lookup, and is
// always listed as found.
type listing struct {
	id, name, support string
	lookup            *lookup
}

func (l listing) found() bool {
	if l.lookup == nil {
		return true
	}
	f := l.lookup.get()
	return f.Install != "" || f.Profile != ""
}

// homePage is made on each request, so that a game installed after the hub starts moves up.
func homePage(listings []listing) string {
	var found, missing strings.Builder
	for _, l := range listings {
		link := fmt.Sprintf("<li><a href=\"/%s/\">%s</a>", l.id, html.EscapeString(l.name))
		if !l.found() {
			missing.WriteString(link + "</li>\n")
			continue
		}
		found.WriteString(link)
		if l.support != "" {
			fmt.Fprintf(&found, "<br>%s", html.EscapeString(l.support))
		}
		if l.lookup != nil {
			savesOnly := l.lookup.savesOnly()
			for _, line := range l.lookup.game.TierLines(savesOnly) {
				fmt.Fprintf(&found, "<br>%s", html.EscapeString(line))
			}
			if len(l.lookup.game.Adapter.Files) > 0 && !savesOnly {
				fmt.Fprintf(&found, "<br>%s", l.lookup.installState().sentence(l.id))
			}
		}
		found.WriteString("</li>\n")
	}
	page := "<!doctype html>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width\">\n<title>GBSP</title>\n<ul>\n" + found.String() + "</ul>\n"
	if missing.Len() > 0 {
		page += "<h2>Not found on this machine</h2>\n<p>If no launcher GBSP can read has one of these games, set its install folder in the config, as games.&lt;id&gt;.install.</p>\n<ul>\n" + missing.String() + "</ul>\n"
	}
	return page
}

func (h Hub) Handler() (http.Handler, error) {
	mux := http.NewServeMux()
	var listings []listing
	mounted := map[string]bool{}
	mount := func(l *listing, handler func() (http.Handler, error)) error {
		id := l.id
		if id == "" || strings.Trim(id, "abcdefghijklmnopqrstuvwxyz0123456789-") != "" {
			return fmt.Errorf("game id %q: want lowercase letters, digits and hyphens", id)
		}
		if mounted[id] {
			return fmt.Errorf("game id %q is taken by another game", id)
		}
		mounted[id] = true
		h, err := handler()
		if err != nil {
			return err
		}
		prefix := "/" + id
		mux.Handle("GET "+prefix+"/", http.StripPrefix(prefix, h))
		listings = append(listings, *l)
		return nil
	}
	for _, g := range h.Games {
		if err := errors.Join(g.ValidateAdapter(), g.validateTiers()); err != nil {
			return nil, declarationError(err)
		}
		l := listing{id: g.ID, name: g.Name, support: g.Support()}
		err := mount(&l, func() (http.Handler, error) {
			client := g.Client
			if dir, ok := h.ClientDirs[g.ID]; ok {
				client = os.DirFS(dir)
			}
			// The game's handler and the home page share one lookup, so launchers' records are read once.
			l.lookup = h.startLookup(g)
			return g.handler(l.lookup.get, client, h.SavesOnly[g.ID])
		})
		if err != nil {
			return nil, declarationError(err)
		}
	}
	for _, o := range h.Outside {
		if err := mount(&listing{id: o.ID, name: o.Name}, func() (http.Handler, error) { return o.proxy(), nil }); err != nil {
			return nil, fmt.Errorf("outside game plugin %q %w: %w", o.ID, ErrInConfig, err)
		}
	}
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, homePage(listings))
	})
	return mux, nil
}

// ErrInConfig marks a hub that cannot start for a mistake in the config, which the player fixes.
var ErrInConfig = errors.New("in the config")

func declarationError(err error) error {
	return fmt.Errorf("%w: a mistake in the game plugin's code, not in the config", err)
}

var locateRetry = 10 * time.Second

// lookupDone is a test seam, called each time a background lookup ends. A lookup takes its copy
// when it is created so that a straggler from one test never reads what the next sets.
var lookupDone = func() {}

type lookup struct {
	hub   Hub
	game  Game
	retry time.Duration
	done  func()

	// found and asked belong to the one running lookup.
	found Folders
	asked bool

	mu        sync.Mutex
	kept      Folders
	installed installState
	next      time.Time
	running   bool
}

// startLookup's get never waits for a launcher's files: a read on a stale network mount can hang
// forever, and every request of the game calls it. It returns what is known so far, while at
// most one lookup at a time runs in the background.
func (h Hub) startLookup(g Game) *lookup {
	l := &lookup{hub: h, game: g, retry: locateRetry, done: lookupDone, running: true}
	go func() {
		for _, dir := range []string{h.Folders[g.ID].Install, h.Folders[g.ID].Profile} {
			if dir != "" && !isDir(dir) {
				log.Printf("%s: %s is set in the config but is not a folder; using it anyway", g.ID, dir)
			}
		}
		if l.run().Install == "" {
			log.Printf("%s: install folder not found yet; set games.%s.install in the config if no launcher GBSP can read has it", g.ID, g.ID)
		}
	}()
	return l
}

func (l *lookup) get() Folders {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.running && !time.Now().Before(l.next) {
		l.running = true
		go l.run()
	}
	return l.kept
}

// run keeps what a finder said only while its install folder is still on disk, so a game
// uninstalled or moved to another library is looked for again. Launchers' files are not read once
// a finder has found the game: from then on the profile folder it named is only checked for on
// disk, and its naming none, as for a native or Windows game, is the answer.
func (l *lookup) run() Folders {
	override := l.hub.Folders[l.game.ID]
	// An install folder set in the config cannot move, so the finders are asked about it only
	// once, for the launcher and profile folder of that copy.
	if !isDir(l.found.Install) && !(override.Install != "" && l.asked) {
		l.found, l.asked = find(l.hub.Finders, l.game), true
	}
	l.mu.Lock()
	l.kept = combine(override, l.found)
	kept := l.kept
	l.mu.Unlock()
	// Reading the adapter's files can hang as a finder can, so it is done here too, after the
	// folders are kept so that the page shows the game found meanwhile.
	state := installUnknown
	if len(l.game.Adapter.Files) > 0 && !l.savesOnly() {
		state = l.game.installState(kept)
	}
	l.mu.Lock()
	l.installed = state
	l.next = time.Now().Add(l.retry)
	l.running = false
	l.mu.Unlock()
	l.done()
	return kept
}

func (l *lookup) savesOnly() bool { return l.hub.SavesOnly[l.game.ID] }

// installState is what the last lookup learned of the adapter's files, without starting one.
func (l *lookup) installState() installState {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.installed
}
