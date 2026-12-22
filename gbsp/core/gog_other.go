//go:build !windows

package core

import (
	"os"
	"path/filepath"
	"runtime"
)

// gogFinder finds a GOG game through Heroic, the launcher Linux players install GOG games with.
func gogFinder() Finder {
	return HeroicFinder(HeroicRoots())
}

// HeroicRoots are the places Heroic keeps its records on this OS: on Linux, in the config folder
// or the Flatpak's; elsewhere, none.
func HeroicRoots() []string {
	config, err := os.UserConfigDir()
	home, errHome := os.UserHomeDir()
	if err != nil || errHome != nil || runtime.GOOS != "linux" {
		return nil
	}
	return []string{
		filepath.Join(config, "heroic"),
		filepath.Join(home, ".var", "app", "com.heroicgameslauncher.hgl", "config", "heroic"),
	}
}
