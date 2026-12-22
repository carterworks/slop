package cyberpunk2077

import (
	"embed"
	"os"
	"path/filepath"
	"runtime"

	"gbsp/core"
)

//go:embed adapter/init.lua
var adapterFiles embed.FS

const steamAppID = 1091500

// cetMods is Cyber Engine Tweaks' mods folder, which it makes on its first start. A mod may write
// only inside its own folder there, so the state files are there too.
const (
	cetMods   = "bin/x64/plugins/cyber_engine_tweaks/mods"
	modFolder = cetMods + "/gbsp"
)

const (
	cetNeed          = "Cyber Engine Tweaks installed"
	launchOptionNeed = "Launch option set"
)

var adapter = core.Adapter{
	Files: []core.AdapterFile{{
		Path:    modFolder + "/init.lua",
		Content: func() ([]byte, error) { return adapterFiles.ReadFile("adapter/init.lua") },
	}},
	Needs: []core.Need{{
		Name: cetNeed,
		Help: "Install Cyber Engine Tweaks (https://github.com/maximegmd/CyberEngineTweaks/releases; GBSP was checked with 1.38.1) into Cyberpunk 2077's game folder, then start the game once so that it makes its mods folder.",
		Check: func(f core.Folders) core.NeedState {
			if f.Install == "" {
				return core.NotChecked
			}
			return core.MetIf(isFile(f.Install, "bin/x64/version.dll") &&
				isFile(f.Install, "bin/x64/plugins/cyber_engine_tweaks.asi") && isDir(f.Install, cetMods))
		},
	}, {
		Name: launchOptionNeed,
		Help: `Set Cyberpunk 2077's launch options to WINEDLLOVERRIDES="winmm,version=n,b" %command% so that Cyber Engine Tweaks loads under Proton or Wine, with the setting first if they hold another command, such as a performance overlay, since after one it does not reach the game; in Steam, they are in the game's Properties.`,
		Check: func(f core.Folders) core.NeedState {
			return launchOptionState(runtime.GOOS, f, core.SteamRoots())
		},
	}},
}

// live is what the adapter writes about once a second while the game runs.
var live = core.StateFiles{
	Dir:       modFolder,
	Documents: map[string]core.Document{"live": {File: "live.json", Default: `{"player":null}`}},
}

func isFile(root, path string) bool {
	info, err := os.Stat(filepath.Join(root, filepath.FromSlash(path)))
	return err == nil && info.Mode().IsRegular()
}

func isDir(root, path string) bool {
	info, err := os.Stat(filepath.Join(root, filepath.FromSlash(path)))
	return err == nil && info.IsDir()
}

// Cyber Engine Tweaks is loaded by the version.dll it places in the game folder.
func launchOptionState(goos string, f core.Folders, steamRoots []string) core.NeedState {
	return core.SteamDLLOverrides(goos, f, steamRoots, steamAppID, "version")
}
