package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"gbsp/core"
	"gbsp/games/demo"
)

const adapterUsage = "usage: gbsp [flags] adapter [install <id> | remove <id>]"

// adapterCommand runs on the gaming PC only: the hub has no route that reaches it (ADR 0005).
type adapterCommand struct {
	games   []core.Game
	rerun   string
	folders func(core.Game) core.Folders
	// config is the config file's path, and savesOnly the games it keeps to the saves tier.
	config    string
	savesOnly map[string]bool
}

func (c adapterCommand) run(args []string) error {
	if len(args) == 1 {
		for i, g := range c.games {
			if i > 0 {
				fmt.Println()
			}
			if err := c.report(g); err != nil {
				return err
			}
		}
		return nil
	}
	if len(args) != 3 || args[1] != "install" && args[1] != "remove" {
		return errors.New(adapterUsage)
	}
	verb, id := args[1], args[2]
	i := slices.IndexFunc(c.games, func(g core.Game) bool { return g.ID == id })
	if i < 0 {
		err := fmt.Errorf("adapter %s %s: GBSP knows no game with that id", verb, id)
		if id == demo.Game.ID {
			err = fmt.Errorf("%w (the demo needs -demo)", err)
		}
		return err
	}
	g := c.games[i]
	if hasNoAdapter(g) {
		return fmt.Errorf("adapter %s %s: %s has no adapter", verb, id, g.Name)
	}
	if verb == "install" && c.savesOnly[id] {
		return fmt.Errorf("adapter install %s: games.%s.tier in %s keeps %s to what the game writes, so GBSP installs no adapter in it; to install it, take \"tier\": %q out of games.%s there", id, id, c.config, g.Name, core.SavesTier, id)
	}
	if verb == "install" {
		return c.install(g)
	}
	return c.remove(g)
}

func hasNoAdapter(g core.Game) bool {
	return len(g.Adapter.Files) == 0 && len(g.Adapter.Needs) == 0
}

// findFolders treats a folder that is not on disk as not known, so that a mistyped path in the
// config is never created as a game's folder.
func findFolders(config core.Config) func(core.Game) core.Folders {
	return func(g core.Game) core.Folders {
		f := g.FindFolders(config.Games[g.ID].Folders, core.Finders())
		if !isDir(f.Install) {
			f.Install = ""
		}
		if !isDir(f.Profile) {
			f.Profile = ""
		}
		return f
	}
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return path != "" && err == nil && info.IsDir()
}

func (c adapterCommand) report(g core.Game) error {
	if hasNoAdapter(g) {
		fmt.Printf("%s, id %s: no adapter.\n", g.Name, g.ID)
		printSupport(g)
		printTiers(g, false)
		return nil
	}
	// A player who chose no adapter in the game is told of one still there, but not of its needs.
	if c.savesOnly[g.ID] {
		fmt.Printf("%s, id %s:\n", g.Name, g.ID)
		printSupport(g)
		printTiers(g, true)
		if c.placed(g) {
			fmt.Printf("  Its adapter is still installed in the game. To remove it, run: %s adapter remove %s\n", c.rerun, g.ID)
		}
		return nil
	}
	folders := c.folders(g)
	// Most players own few of the games GBSP knows: one that is not here gets a line, not a list
	// of needs that cannot be checked.
	if folders == (core.Folders{}) {
		fmt.Printf("%s, id %s: not found on this machine. If no launcher GBSP can read has it, set games.%s.install in the config.\n", g.Name, g.ID, g.ID)
		return nil
	}
	s, err := g.AdapterStatus(folders)
	if err != nil {
		return err
	}
	fmt.Printf("%s, id %s:\n", g.Name, g.ID)
	printSupport(g)
	printTiers(g, false)
	toInstall := false
	if len(s.Files) > 0 {
		fmt.Println("  Adapter files:")
	}
	for _, f := range s.Files {
		line := fmt.Sprintf("%s: %s", where(f.AdapterFile, folders), f.State)
		if f.State == core.CannotSupply && f.Err != nil {
			line += ": " + f.Err.Error()
		}
		fmt.Println("    " + line)
		toInstall = toInstall || f.State == core.Missing || f.State == core.Differs
	}
	if len(s.Needs) > 0 {
		fmt.Println("  Needs:")
	}
	for _, n := range s.Needs {
		switch n.State {
		case core.Met:
			fmt.Printf("    %s: met\n", n.Name)
		case core.NotChecked:
			fmt.Printf("    %s: not checked. %s\n", n.Name, n.Help)
		default:
			fmt.Printf("    %s: not met. %s\n", n.Name, n.Help)
		}
	}
	if toInstall {
		fmt.Printf("  To install it, run: %s adapter install %s\n", c.rerun, g.ID)
	}
	return nil
}

// placed is whether any of g's adapter files is in its folders, in whatever version.
func (c adapterCommand) placed(g core.Game) bool {
	folders := c.folders(g)
	return slices.ContainsFunc(g.Adapter.Files, func(f core.AdapterFile) bool {
		path := onDisk(f, folders)
		_, err := os.Lstat(path)
		return path != "" && err == nil
	})
}

func printSupport(g core.Game) {
	if support := g.Support(); support != "" {
		fmt.Println("  " + support)
	}
}

func printTiers(g core.Game, savesOnly bool) {
	for _, line := range g.TierLines(savesOnly) {
		fmt.Println("  " + line)
	}
}

// onDisk is where f goes, or "" while its root folder is not known.
func onDisk(f core.AdapterFile, folders core.Folders) string {
	root := folders.Install
	if f.InProfile {
		root = folders.Profile
	}
	if root == "" {
		return ""
	}
	return filepath.Join(root, filepath.FromSlash(f.Path))
}

func where(f core.AdapterFile, folders core.Folders) string {
	if path := onDisk(f, folders); path != "" {
		return path
	}
	if f.InProfile {
		return f.Path + " in the profile folder"
	}
	return f.Path + " in the install folder"
}

func (c adapterCommand) install(g core.Game) error {
	folders := c.folders(g)
	before, err := g.AdapterStatus(folders)
	if err != nil {
		return err
	}
	if err := g.InstallAdapter(folders); err != nil {
		return err
	}
	fmt.Printf("Installed the adapter of %s:\n", g.Name)
	for _, f := range before.Files {
		done := "placed"
		if f.State == core.Placed {
			done = "already placed"
		}
		fmt.Printf("  %s %s\n", done, where(f.AdapterFile, folders))
	}
	printNeeds(before.Needs, core.NotMet, "It will not work until this is done:")
	printNeeds(before.Needs, core.NotChecked, "GBSP could not check whether this is done:")
	return nil
}

func printNeeds(needs []core.NeedStatus, state core.NeedState, heading string) {
	var lines []string
	for _, n := range needs {
		if n.State == state {
			lines = append(lines, fmt.Sprintf("  %s: %s", n.Name, n.Help))
		}
	}
	if len(lines) > 0 {
		fmt.Println(heading)
		fmt.Println(strings.Join(lines, "\n"))
	}
}

func (c adapterCommand) remove(g core.Game) error {
	folders := c.folders(g)
	var ours, unknown []string
	placed := map[string]int{}
	for _, f := range g.Adapter.Files {
		path := onDisk(f, folders)
		if path == "" {
			unknown = append(unknown, where(f, folders))
			continue
		}
		top := onDisk(core.AdapterFile{InProfile: f.InProfile, Path: f.Ours()}, folders)
		if _, err := os.Lstat(top); err != nil {
			continue
		}
		if !slices.Contains(ours, top) {
			ours = append(ours, top)
		}
		if _, err := os.Lstat(path); err == nil {
			placed[top]++
		}
	}
	var lines []string
	for _, top := range ours {
		lines = append(lines, removal(top, placed[top]))
	}
	if err := g.RemoveAdapter(folders); err != nil {
		return err
	}
	if len(lines) == 0 {
		fmt.Printf("No adapter files of %s were installed.\n", g.Name)
	} else {
		fmt.Printf("Removed the adapter of %s:\n", g.Name)
		for _, line := range lines {
			fmt.Println("  " + line)
		}
	}
	for _, path := range unknown {
		fmt.Printf("Did not look for %s: that folder is not known.\n", path)
	}
	return nil
}

// removal describes what removing top deletes: a folder is counted, not listed, since an adapter
// may have written hundreds of files in it.
func removal(top string, placed int) string {
	info, err := os.Lstat(top)
	if err != nil || !info.IsDir() {
		return top
	}
	total := 0
	filepath.WalkDir(top, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			total++
		}
		return nil
	})
	var held []string
	if placed > 0 {
		held = append(held, "the "+files(placed)+" GBSP placed")
	}
	if wrote := total - placed; wrote > 0 {
		held = append(held, files(wrote)+" the adapter wrote")
	}
	if len(held) == 0 {
		return top + ", an empty folder"
	}
	return top + ", a folder with " + strings.Join(held, " and ")
}

func files(n int) string {
	if n == 1 {
		return "1 file"
	}
	return fmt.Sprintf("%d files", n)
}
