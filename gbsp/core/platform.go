package core

import "os"

// Finders are the finders for this OS, in the order the hub asks them.
func Finders() []Finder {
	return []Finder{SteamFinder(SteamRoots()), gogFinder()}
}

// withOwnProfile gives a game found on Windows the player's own profile folder when neither the
// config nor a finder gave it one, since a Windows game runs as the player.
func withOwnProfile(goos string, f Folders) Folders {
	if goos == "windows" && f.Install != "" && f.Profile == "" {
		f.Profile, _ = os.UserHomeDir()
	}
	return f
}
