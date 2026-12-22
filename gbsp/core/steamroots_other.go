//go:build !windows

package core

import (
	"os"
	"path/filepath"
	"runtime"
)

// SteamRoots are the places Steam is usually installed on this OS: on Linux, under the home
// folder; elsewhere, none.
func SteamRoots() []string {
	home, err := os.UserHomeDir()
	if err != nil || runtime.GOOS != "linux" {
		return nil
	}
	return []string{
		filepath.Join(home, ".local", "share", "Steam"),
		filepath.Join(home, ".steam", "steam"),
	}
}
