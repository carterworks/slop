package core

import (
	"strconv"
	"syscall"
)

// GOGLauncher is the launcher the Windows GOG finder names in Folders.Launcher.
const GOGLauncher = "gog"

// gogFinder finds a GOG game where GOG's installer and GOG Galaxy record it in the registry. The
// profile folder is left to the lookup, which gives a Windows game the player's own.
func gogFinder() Finder {
	return Finder{Launcher: GOGLauncher, Find: func(g Game) Folders {
		if g.Launchers.GOG == 0 {
			return Folders{}
		}
		install := registryString(syscall.HKEY_LOCAL_MACHINE, `SOFTWARE\WOW6432Node\GOG.com\Games\`+strconv.Itoa(g.Launchers.GOG), "path")
		if !isDir(install) {
			return Folders{}
		}
		return Folders{Install: install}
	}}
}
