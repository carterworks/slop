package core

import (
	"bytes"
	"errors"
	"fmt"
	"html"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Adapter is what a game plugin declares GBSP adds to its game: the adapter files GBSP places,
// and the needs it can only check. The zero Adapter is a game with no adapter.
//
// GBSP keeps no record of an install. A file is GBSP's because of its name (see AdapterFile.Path),
// so GBSP may replace or delete it without asking, and never touches anything else: it creates no
// folder that is not its own by name either.
type Adapter struct {
	Files []AdapterFile
	Needs []Need
}

// AdapterFile is one of the adapter files GBSP places in a game's folders.
type AdapterFile struct {
	// InProfile puts the file under Folders.Profile instead of Folders.Install.
	InProfile bool
	// Path is where the file goes, relative to its root folder and slash-separated on every
	// platform, such as "mods/gbsp/init.lua". At least one element must start with "gbsp": the
	// first that does, and everything under it, is GBSP's to create, replace and delete, and the
	// folder holding it must already be in the game. It must not be empty or absolute, and must not
	// hold "." or ".." elements, empty elements, backslashes or colons. Two files must not share a
	// root and a path. ValidateAdapter enforces this.
	Path string
	// Content returns the file's bytes, carried in the binary or generated on this machine. It is
	// called each time GBSP reports on or places the file and its root folder is known, which
	// includes the hub's background lookups for the home page, so it may run many times. An error
	// means GBSP cannot supply the file: return one wrapping ErrNotBuilt for a prebuilt file this
	// hub was built without.
	Content func() ([]byte, error)
}

// Need is something an adapter needs that GBSP cannot do by placing a file, such as a mod loader
// or a Steam launch option. GBSP checks it and reports it, but never does it.
type Need struct {
	Name string
	// Help tells the player what to do, shown when the need is not met or not checked.
	Help string
	// Check reports whether the need is met for a game in these folders, either of which may be
	// "". It answers NotChecked when it cannot tell, rather than guessing.
	Check func(Folders) NeedState
}

type NeedState int

const (
	NotMet NeedState = iota
	Met
	// NotChecked means GBSP cannot tell on this machine, for example a setting kept by a launcher
	// it cannot read.
	NotChecked
)

// MetIf is Met when met is true and NotMet otherwise, for a check that can always tell.
func MetIf(met bool) NeedState {
	if met {
		return Met
	}
	return NotMet
}

// ErrNotBuilt is what AdapterFile.Content wraps when a prebuilt file was not built into this hub.
var ErrNotBuilt = errors.New("not built into this hub")

// FileState is where one adapter file stands on this machine.
type FileState int

const (
	// FolderUnknown: the file's root folder is not known, so where it goes is not either.
	FolderUnknown FileState = iota
	Missing
	// Placed: the file is there with the bytes Content returns.
	Placed
	// Differs: a file is there with other bytes, such as an older version of it.
	Differs
	// CannotSupply: Content returned an error, kept in FileStatus.Err.
	CannotSupply
)

func (s FileState) String() string {
	switch s {
	case FolderUnknown:
		return "folder not known"
	case Missing:
		return "missing"
	case Placed:
		return "placed"
	case Differs:
		return "differs"
	case CannotSupply:
		return "cannot be supplied"
	}
	return fmt.Sprintf("FileState(%d)", int(s))
}

type FileStatus struct {
	AdapterFile
	State FileState
	// Err is Content's error when State is CannotSupply.
	Err error
}

type NeedStatus struct {
	Need
	State NeedState
}

// AdapterStatus is a report on a game's adapter, in the order the files and needs are declared.
type AdapterStatus struct {
	Files []FileStatus
	Needs []NeedStatus
}

// ValidateAdapter returns an error naming the game and the file or need if g's adapter
// declaration is invalid (see AdapterFile.Path). The hub refuses to start with one, and the other
// adapter methods refuse to act on one.
func (g Game) ValidateAdapter() error {
	type key struct {
		inProfile bool
		path      string
	}
	seen := map[key]bool{}
	for _, f := range g.Adapter.Files {
		problem := pathProblem(f.Path)
		if problem == "" && f.Content == nil {
			problem = "has no Content"
		}
		if problem == "" && seen[key{f.InProfile, f.Path}] {
			problem = "is declared twice"
		}
		if problem != "" {
			return fmt.Errorf("game %q: adapter file %q %s", g.ID, f.Path, problem)
		}
		seen[key{f.InProfile, f.Path}] = true
	}
	for _, n := range g.Adapter.Needs {
		if n.Check == nil {
			return fmt.Errorf("game %q: adapter need %q has no Check", g.ID, n.Name)
		}
	}
	return nil
}

func pathProblem(path string) string {
	if problem := plainPathProblem(path); problem != "" {
		return problem
	}
	if !slices.ContainsFunc(strings.Split(path, "/"), isOurs) {
		return `has no element starting with "gbsp"`
	}
	return ""
}

func plainPathProblem(path string) string {
	if strings.ContainsAny(path, `\:`) {
		return "holds a backslash or a colon"
	}
	for _, elem := range strings.Split(path, "/") {
		switch elem {
		case "", ".", "..":
			return "is not a plain relative path"
		}
	}
	return ""
}

// AdapterStatus reports on each of g's adapter files and needs for a game in folders. It reads
// the game's folders and changes nothing.
func (g Game) AdapterStatus(folders Folders) (AdapterStatus, error) {
	if err := g.ValidateAdapter(); err != nil {
		return AdapterStatus{}, err
	}
	var s AdapterStatus
	for _, f := range g.Adapter.Files {
		file := FileStatus{AdapterFile: f}
		file.State, file.Err = fileState(f, folders)
		if file.State != CannotSupply && file.Err != nil {
			return AdapterStatus{}, fmt.Errorf("game %q: adapter file %q: %w", g.ID, f.Path, file.Err)
		}
		s.Files = append(s.Files, file)
	}
	for _, n := range g.Adapter.Needs {
		s.Needs = append(s.Needs, NeedStatus{Need: n, State: n.Check(folders)})
	}
	return s, nil
}

// installState is where a game's adapter files stand together, as the home page tells a player.
type installState int

const (
	installUnknown installState = iota
	notInstalled
	olderInstalled
	installed
	notCarried
)

// installState reads the game's folders but checks no need, since some read a launcher's settings.
func (g Game) installState(folders Folders) installState {
	state := installed
	for _, f := range g.Adapter.Files {
		s, err := fileState(f, folders)
		switch {
		case s == CannotSupply:
			return notCarried
		case err != nil || s == FolderUnknown:
			return installUnknown
		case s == Differs:
			state = olderInstalled
		case s == Missing && state == installed:
			state = notInstalled
		}
	}
	return state
}

// sentence is HTML: it names the command that installs the adapter.
func (s installState) sentence(id string) string {
	command := " run <code>gbsp adapter install " + html.EscapeString(id) + "</code> on the gaming PC."
	switch s {
	case notInstalled:
		return "Its adapter is not installed. To install it," + command
	case olderInstalled:
		return "An older version of its adapter is installed. To update it," + command
	case installed:
		return "Its adapter is installed."
	case notCarried:
		return "This copy of GBSP was built without its adapter."
	}
	return "Whether its adapter is installed is not known yet."
}

func fileState(f AdapterFile, folders Folders) (FileState, error) {
	disk, ok := f.diskPath(folders)
	if !ok {
		return FolderUnknown, nil
	}
	want, err := f.Content()
	if err != nil {
		return CannotSupply, err
	}
	have, err := os.ReadFile(disk)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return Missing, nil
	case err != nil:
		return Missing, err
	case bytes.Equal(have, want):
		return Placed, nil
	}
	return Differs, nil
}

func (f AdapterFile) root(folders Folders) string {
	if f.InProfile {
		return folders.Profile
	}
	return folders.Install
}

func (f AdapterFile) diskPath(folders Folders) (string, bool) {
	root := f.root(folders)
	return filepath.Join(root, filepath.FromSlash(f.Path)), root != ""
}

func isOurs(elem string) bool { return strings.HasPrefix(elem, "gbsp") }

// Ours is the start of a valid Path that is GBSP's, up to and including its first element
// starting with "gbsp", such as "mods/gbsp" for "mods/gbsp/init.lua". It is all of Path when
// that element is the file itself.
func (f AdapterFile) Ours() string {
	return strings.Join(strings.Split(f.Path, "/")[:f.oursAt()+1], "/")
}

func (f AdapterFile) oursAt() int { return slices.IndexFunc(strings.Split(f.Path, "/"), isOurs) }

// linkAmong is the first of elements from to to of f's path, below its root folder, that is a
// link; "" when none is. What is past an element that does not exist is not looked at, since it
// does not exist either.
func (f AdapterFile) linkAmong(folders Folders, from, to int) (string, error) {
	path := f.root(folders)
	if path == "" {
		return "", nil
	}
	for i, elem := range strings.Split(f.Path, "/")[:to] {
		path = filepath.Join(path, elem)
		if i < from {
			continue
		}
		info, err := os.Lstat(path)
		if errors.Is(err, fs.ErrNotExist) {
			return "", nil
		}
		if err != nil {
			return "", err
		}
		// Since Go 1.23 a Windows junction is irregular rather than a symbolic link, and it leads
		// elsewhere just as one does.
		if info.Mode()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
			return path, nil
		}
	}
	return "", nil
}

// linkProblem says why GBSP does nothing with f: done is what it would do, such as "places".
func linkProblem(g Game, f AdapterFile, link string, err error, done string) error {
	if err != nil {
		return fmt.Errorf("game %q: adapter file %q: %w", g.ID, f.Path, err)
	}
	return fmt.Errorf("game %q: adapter file %q: %s is a link, and GBSP %s nothing through a link, since where it leads is not the game's; replace it with a folder or take it away", g.ID, f.Path, link, done)
}

// holder is the folder holding Ours. GBSP neither creates it nor deletes it.
func (f AdapterFile) holder(folders Folders) string {
	return filepath.Dir(filepath.Join(f.root(folders), filepath.FromSlash(f.Ours())))
}

// InstallAdapter places each of g's adapter files for a game in folders, creating the folders
// that are GBSP's by name. Each file is written whole under a temporary name and renamed into
// place, so the game never reads half of one. A file already placed is not written again; one that
// differs is replaced, since its name makes it GBSP's.
//
// If a file's root folder is not known, the folder holding what is GBSP's of its path is not in
// the game (a mod loader that is not installed, say), a link lies anywhere on its path below the
// root folder (a developer's working copy, say) or its Content fails, nothing is placed and the
// error says which file. Needs are not checked: reporting them is for the caller, through
// AdapterStatus.
func (g Game) InstallAdapter(folders Folders) error {
	if err := g.ValidateAdapter(); err != nil {
		return err
	}
	var problems []error
	contents := make([][]byte, len(g.Adapter.Files))
	for i, f := range g.Adapter.Files {
		if _, ok := f.diskPath(folders); !ok {
			root := "install"
			if f.InProfile {
				root = "profile"
			}
			problems = append(problems, fmt.Errorf("game %q: adapter file %q: the game's %s folder is not known", g.ID, f.Path, root))
			continue
		}
		if holder := f.holder(folders); !isDir(holder) {
			problems = append(problems, fmt.Errorf("game %q: adapter file %q: the folder %s does not exist", g.ID, f.Path, holder))
		}
		if link, err := f.linkAmong(folders, 0, len(strings.Split(f.Path, "/"))); err != nil || link != "" {
			problems = append(problems, linkProblem(g, f, link, err, "places"))
		}
		data, err := f.Content()
		if err != nil {
			problems = append(problems, fmt.Errorf("game %q: adapter file %q: %w", g.ID, f.Path, err))
		}
		contents[i] = data
	}
	if err := errors.Join(problems...); err != nil {
		return err
	}
	for i, f := range g.Adapter.Files {
		disk, _ := f.diskPath(folders)
		if err := place(disk, contents[i]); err != nil {
			return fmt.Errorf("game %q: adapter file %q: %w", g.ID, f.Path, err)
		}
	}
	return nil
}

func place(file string, data []byte) error {
	if have, err := os.ReadFile(file); err == nil && bytes.Equal(have, data) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), filepath.Base(file)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err := errors.Join(err, tmp.Chmod(0o644), tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), file)
}

// RemoveAdapter deletes what is GBSP's of each of g's adapter files (see AdapterFile.Ours) for a
// game in folders, with everything in it, whatever put it there: an adapter GBSP placed may write
// files of its own beside it. A symbolic link in it is deleted, never followed. It touches
// nothing else, and succeeds when the adapter is not installed. A file whose root folder is not
// known is skipped. If a link lies between the root folder and what is GBSP's, what it leads to
// is not the game's, so nothing is deleted and the error says which link; the root folder may be
// a link itself, as a game library on another drive often is.
func (g Game) RemoveAdapter(folders Folders) error {
	if err := g.ValidateAdapter(); err != nil {
		return err
	}
	for _, f := range g.Adapter.Files {
		if link, err := f.linkAmong(folders, 0, f.oursAt()); err != nil || link != "" {
			return linkProblem(g, f, link, err, "deletes")
		}
	}
	for _, f := range g.Adapter.Files {
		root := f.root(folders)
		if root == "" {
			continue
		}
		if err := os.RemoveAll(filepath.Join(root, filepath.FromSlash(f.Ours()))); err != nil {
			return fmt.Errorf("game %q: adapter file %q: %w", g.ID, f.Path, err)
		}
	}
	return nil
}
