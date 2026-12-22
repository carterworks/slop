package core_test

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"gbsp/core"
)

func localConfig(t *testing.T, root, user, apps string) {
	t.Helper()
	write(t, filepath.Join(root, "userdata", user, "config", "localconfig.vdf"), `"UserLocalConfigStore"
{
	"friends"
	{
		"4242"
		{
			"LaunchOptions"		"from friends"
		}
	}
	"Software"
	{
		"Valve"
		{
			"Steam"
			{
				"apps"
				{
`+apps+`
				}
			}
		}
	}
}
`)
}

func launchOptions(t *testing.T, roots []string, appID int, want ...string) {
	t.Helper()
	if got := core.SteamLaunchOptions(roots, appID); !slices.Equal(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestLaunchOptionsAreUnescaped(t *testing.T) {
	root := t.TempDir()
	localConfig(t, root, "100", `
					"4242"
					{
						"LastPlayed"		"1700000000"
						"LaunchOptions"		"TEST_VAR=\"a b\" C:\\dir %command%"
					}`)
	launchOptions(t, []string{root}, 4242, `TEST_VAR="a b" C:\dir %command%`)
}

func TestLaunchOptionsOfEveryUser(t *testing.T) {
	root := t.TempDir()
	localConfig(t, root, "100", `"4242" { "LaunchOptions" "first %command%" }`)
	localConfig(t, root, "200", `"4242" { "LaunchOptions" "second %command%" }`)
	launchOptions(t, []string{filepath.Join(t.TempDir(), "missing"), root}, 4242, "first %command%", "second %command%")
}

func TestUsersWithoutLaunchOptionsContributeNothing(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "userdata", "anonymous", "config"), 0o755); err != nil {
		t.Fatal(err)
	}
	localConfig(t, root, "100", `"9999" { "LaunchOptions" "other game" }`)
	localConfig(t, root, "200", `"4242" { "LastPlayed" "1700000000" }`)
	localConfig(t, root, "300", `"4242" { "LaunchOptions" "" }`)
	localConfig(t, root, "400", `"4242" { "LaunchOptions" "set %command%" }`)
	launchOptions(t, []string{root}, 4242, "set %command%")
}

func TestLaunchOptionsUnderAnotherPathAreIgnored(t *testing.T) {
	root := t.TempDir()
	localConfig(t, root, "100", `"9999" { "4242" { "LaunchOptions" "nested too deep" } }`)
	launchOptions(t, []string{root}, 4242)
}

func TestLaunchOptionsKeyPathIgnoresCase(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "userdata", "100", "config", "localconfig.vdf"), `"UserLocalConfigStore"
{
	"software" { "valve" { "Steam" { "Apps" { "4242" { "launchoptions" "lower %command%" } } } } }
}
`)
	launchOptions(t, []string{root}, 4242, "lower %command%")
}

func TestLaunchOptionsOfAppZeroAreNothing(t *testing.T) {
	root := t.TempDir()
	localConfig(t, root, "100", `"0" { "LaunchOptions" "zero" }`)
	launchOptions(t, []string{root}, 0)
}

// steamWithOptions is a made-up Steam folder with one user for each of options, each set for app
// 4242 as Steam's field holds it, with a double quote escaped.
func steamWithOptions(t *testing.T, options ...string) []string {
	t.Helper()
	root := t.TempDir()
	for i, o := range options {
		localConfig(t, root, strconv.Itoa(100+i), `"4242" { "LaunchOptions" "`+strings.ReplaceAll(o, `"`, `\"`)+`" }`)
	}
	return []string{root}
}

var fromSteam = core.Folders{Install: "found", Launcher: core.SteamLauncher}

func TestDLLOverridesAreReadAsTheShellReadsThem(t *testing.T) {
	for options, want := range map[string]core.NeedState{
		`MANGOHUD=1 %command%`:                                                core.NotMet,
		`WINEDLLOVERRIDES="winmm,version=n,b" %command%`:                      core.Met,
		`WINEDLLOVERRIDES="version=n" %command%`:                              core.Met,
		`WINEDLLOVERRIDES="dxgi=n,b;version,winmm=n,b" %command%`:             core.Met,
		`WINEDLLOVERRIDES=winmm,version=n,b %command%`:                        core.Met,
		`WINEDLLOVERRIDES='version=n,b;winmm=n,b' %command%`:                  core.Met,
		`WINEDLLOVERRIDES=version"=n,b" %command%`:                            core.Met,
		`WINEDLLOVERRIDES="Version=N,B" %command%`:                            core.Met,
		`WINEDLLOVERRIDES="winmm, version=n,b" %command%`:                     core.Met,
		`MANGOHUD=1 WINEDLLOVERRIDES="version=n,b" gamemoderun %command%`:     core.Met,
		`env WINEDLLOVERRIDES=version=n %command% -skipStartScreen`:           core.Met,
		`WINEDLLOVERRIDES="version=b" %command%`:                              core.NotMet,
		`WINEDLLOVERRIDES="version=" %command%`:                               core.NotMet,
		`WINEDLLOVERRIDES="version=n,b;version=b" %command%`:                  core.NotMet,
		`WINEDLLOVERRIDES="myversion=n,b" %command%`:                          core.NotMet,
		`WINEDLLOVERRIDES="version.dll=n,b" %command%`:                        core.NotMet,
		`MY_WINEDLLOVERRIDES="version=n,b" %command%`:                         core.NotMet,
		`WINEDLLOVERRIDES="winhttp=n,b" %command% version=n`:                  core.NotMet,
		`%command% WINEDLLOVERRIDES="version=n,b"`:                            core.NotMet,
		`WINEDLLOVERRIDES="version=n,b"`:                                      core.NotMet,
		`WINEDLLOVERRIDES="version=n,b" WINEDLLOVERRIDES="d3d11=n" %command%`: core.NotMet,
		`WINEDLLOVERRIDES="d3d11=n" WINEDLLOVERRIDES="version=n,b" %command%`: core.Met,
		`DXVK_HUD=1 PROTON_LOG=1 WINEDLLOVERRIDES=version=n %command%`:        core.Met,
		`WINEDLLOVERRIDES=version=n mangohud gamemoderun %command%`:           core.Met,
		`MANGOHUD=1 env WINEDLLOVERRIDES=version=n gamemoderun %command%`:     core.Met,
		`WINEDLLOVERRIDES=version=n env env A=1 %command%`:                    core.Met,
		`WINEDLLOVERRIDES='$X;version=n' %command%`:                           core.Met,
		`WINEDLLOVERRIDES=version\=n %command%`:                               core.Met,
		`WINEDLLOVERRIDES="$X" WINEDLLOVERRIDES=version=n %command%`:          core.Met,
		`wmctrl -s 7; sleep 2; gamemoderun %command%`:                         core.NotMet,
		`MY_WINEDLLOVERRIDES=version=n mangohud %command%`:                    core.NotMet,
		`gamemoderun WINEDLLOVERRIDES=version=n,b %command%`:                  core.NotChecked,
		`mangohud %command% WINEDLLOVERRIDES=version=n,b`:                     core.NotChecked,
		`"WINEDLLOVERRIDES=version=n" %command%`:                              core.NotChecked,
		`WINEDLLOVERRIDES\=version=n %command%`:                               core.NotChecked,
		`sh -c "WINEDLLOVERRIDES=version=n %command%"`:                        core.NotChecked,
		`WINEDLLOVERRIDES="%command%"`:                                        core.NotChecked,
		`WINEDLLOVERRIDES=version=n; %command%`:                               core.NotChecked,
		`export WINEDLLOVERRIDES=version=n; %command%`:                        core.NotChecked,
		`WINEDLLOVERRIDES=version=n && %command%`:                             core.NotChecked,
		`WINEDLLOVERRIDES=version=n %command% | tee log`:                      core.NotChecked,
		`(WINEDLLOVERRIDES=version=n %command%)`:                              core.NotChecked,
		"WINEDLLOVERRIDES=version=n\n%command%":                               core.NotChecked,
		`WINEDLLOVERRIDES="$X;version=n" %command%`:                           core.NotChecked,
		"WINEDLLOVERRIDES=`x`version=n %command%":                             core.NotChecked,
		`env -i WINEDLLOVERRIDES=version=n %command%`:                         core.NotChecked,
		`WINEDLLOVERRIDES=version=n env -u WINEDLLOVERRIDES %command%`:        core.NotChecked,
	} {
		if got := core.SteamDLLOverrides("linux", fromSteam, steamWithOptions(t, options), 4242, "version"); got != want {
			t.Errorf("%s: got %v, want %v", options, got, want)
		}
	}
}

func TestEveryDLLMustBeOverridden(t *testing.T) {
	roots := steamWithOptions(t, `WINEDLLOVERRIDES="winmm=n,b" %command%`)
	if got := core.SteamDLLOverrides("linux", fromSteam, roots, 4242, "winmm", "version"); got != core.NotMet {
		t.Errorf("with version.dll not overridden: got %v, want NotMet", got)
	}
	roots = steamWithOptions(t, `WINEDLLOVERRIDES="winmm,version=n,b" %command%`)
	if got := core.SteamDLLOverrides("linux", fromSteam, roots, 4242, "winmm", "version"); got != core.Met {
		t.Errorf("with both overridden: got %v, want Met", got)
	}
}

func TestDLLOverridesWithNoLaunchOptionsAreNotMet(t *testing.T) {
	if got := core.SteamDLLOverrides("linux", fromSteam, steamWithOptions(t), 4242, "version"); got != core.NotMet {
		t.Errorf("got %v, want NotMet", got)
	}
}

func TestDLLOverridesAreNotCheckedWhenSteamUsersDisagree(t *testing.T) {
	set, other := `WINEDLLOVERRIDES="version=n,b" %command%`, `MANGOHUD=1 %command%`
	if got := core.SteamDLLOverrides("linux", fromSteam, steamWithOptions(t, set, other), 4242, "version"); got != core.NotChecked {
		t.Errorf("set for one user and not another: got %v, want NotChecked", got)
	}
	if got := core.SteamDLLOverrides("linux", fromSteam, steamWithOptions(t, set, set), 4242, "version"); got != core.Met {
		t.Errorf("set for both users: got %v, want Met", got)
	}
	if got := core.SteamDLLOverrides("linux", fromSteam, steamWithOptions(t, set, "WINEDLLOVERRIDES=version=n; %command%"), 4242, "version"); got != core.NotChecked {
		t.Errorf("set for one user and not certain for another: got %v, want NotChecked", got)
	}
}

func TestDLLOverridesAreNotCheckedForAGameFoundOutsideSteam(t *testing.T) {
	roots := steamWithOptions(t, `WINEDLLOVERRIDES="version=n,b" %command%`)
	for _, launcher := range []string{"", core.HeroicLauncher} {
		if got := core.SteamDLLOverrides("linux", core.Folders{Install: "found", Launcher: launcher}, roots, 4242, "version"); got != core.NotChecked {
			t.Errorf("launcher %q: got %v, want NotChecked whatever Steam holds", launcher, got)
		}
	}
}

func TestDLLOverridesAreMetOffLinux(t *testing.T) {
	roots := steamWithOptions(t, `MANGOHUD=1 %command%`)
	for _, launcher := range []string{core.SteamLauncher, ""} {
		if got := core.SteamDLLOverrides("windows", core.Folders{Install: "found", Launcher: launcher}, roots, 4242, "version"); got != core.Met {
			t.Errorf("launcher %q: got %v, want Met", launcher, got)
		}
	}
}
