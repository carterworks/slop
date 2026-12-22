package core

import (
	"os"
	"path/filepath"
	"syscall"
)

// SteamRoots are where Steam's installer recorded it in the registry, then its default folder.
func SteamRoots() []string {
	var roots []string
	for _, root := range []string{
		registryString(syscall.HKEY_CURRENT_USER, `Software\Valve\Steam`, "SteamPath"),
		registryString(syscall.HKEY_LOCAL_MACHINE, `SOFTWARE\WOW6432Node\Valve\Steam`, "InstallPath"),
	} {
		if root != "" {
			roots = append(roots, root)
		}
	}
	if programFiles := os.Getenv("ProgramFiles(x86)"); programFiles != "" {
		roots = append(roots, filepath.Join(programFiles, "Steam"))
	}
	return roots
}
