package bigwalk

import (
	"embed"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"

	"gbsp/core"
)

// adapter/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:adapter/dist
var adapterBuild embed.FS

const steamAppID = 1478500

var adapter = core.Adapter{
	Files: []core.AdapterFile{{
		Path:    "BepInEx/plugins/gbsp-big-walk.dll",
		Content: func() ([]byte, error) { return adapterDLL(adapterBuild) },
	}},
	Needs: []core.Need{{
		Name: "BepInEx 6 (IL2CPP) installed",
		Help: "Install BepInEx 6 bleeding-edge IL2CPP (x64) into Big Walk's game folder.",
		Check: func(f core.Folders) core.NeedState {
			return core.MetIf(installHas(f, "BepInEx/core/BepInEx.Unity.IL2CPP.dll"))
		},
	}, {
		Name: "Launch option set",
		Help: `Set Big Walk's launch options to WINEDLLOVERRIDES="winhttp=n,b" %command% so that BepInEx loads under Proton or Wine, with the setting first if they hold another command, such as a performance overlay, since after one it does not reach the game; in Steam, they are in the game's Properties.`,
		Check: func(f core.Folders) core.NeedState {
			return launchOptionState(runtime.GOOS, f, core.SteamRoots())
		},
	}, {
		Name: "Older copy of the adapter removed",
		Help: "Delete BepInEx/plugins/BigWalkMinimap.dll from Big Walk's game folder, an older copy of the adapter that would load beside this one.",
		Check: func(f core.Folders) core.NeedState {
			return core.MetIf(f.Install != "" && !installHas(f, "BepInEx/plugins/BigWalkMinimap.dll"))
		},
	}},
}

func installHas(f core.Folders, path string) bool {
	if f.Install == "" {
		return false
	}
	info, err := os.Stat(filepath.Join(f.Install, filepath.FromSlash(path)))
	return err == nil && info.Mode().IsRegular()
}

// BepInEx is loaded by the winhttp.dll it places in the game folder.
func launchOptionState(goos string, f core.Folders, steamRoots []string) core.NeedState {
	return core.SteamDLLOverrides(goos, f, steamRoots, steamAppID, "winhttp")
}

func adapterDLL(build fs.FS) ([]byte, error) {
	data, err := fs.ReadFile(build, "adapter/dist/gbsp-big-walk.dll")
	if err != nil {
		return nil, fmt.Errorf("%w: build the adapter with `nix develop .#big-walk -c dotnet build games/big-walk/adapter -c Release`, then rebuild the hub", core.ErrNotBuilt)
	}
	return data, nil
}
