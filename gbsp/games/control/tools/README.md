# Checking Control in the game

On the owner's PC Control is the GOG copy (product 2049187585), installed through Heroic. It is free of DRM. Steam's manifests do not know it, so `tools/game/launch.sh` is given its folders with `-g` and `-r` (the `in-game-check` skill, "A game Steam did not install"), and Steam's app id, 870780, only names its window and processes. Its saves are `Documents/My Games/Control` under the profile folder. Drive it in `nix develop .#drive`.

With the owner's settings (`"m_eWindowMode": 2` in `renderer.ini`, in the install folder) the game draws only black, under DX11 and DX12 alike, so it runs from a copy of the install whose `renderer.ini` says 1, windowed. It did not rewrite `renderer.ini` on a start to the title screen. `Control_DX11.exe` is the one checked. Pass the game's own executable with `-e`: `Control.exe` starts `Control_DX12.exe` by a bare name, which `close.sh` cannot tie to the install folder, so the window stays open.

Take the lock, `tools/game/screen-lock.sh take <who> 870780`, then, in one shell call, with `G` the install folder and `P` the prefix Heroic records as `winePrefix`:

```sh
A=870780 T=tools/game W=~/.cache/gbsp-drive/<who> G="<install folder>" P="<prefix>"
U="$P/pfx/drive_c/users/steamuser"
$T/saves.sh record "$U/Documents/My Games/Control" <scratch>/saves.before &&
$T/saves.sh record "$G" <scratch>/install.before &&
$T/saves.sh record "$U" <scratch>/profile.before &&
mkdir -p $W && cp -a "$G" $W/install &&
sed -i 's/"m_eWindowMode": 2,/"m_eWindowMode": 1,/' $W/install/renderer.ini &&
GBSP_SCREEN_TOKEN=<token> $T/launch.sh -g "$G" -r "$P" -i $W/install -e Control_DX11.exe -c "Documents/My Games/Control" $A $W
```

- A GOG Galaxy dialog about achievement progress opens in a second window on every start, off to the side of the screen, and the game waits behind it, black. Look at the whole screen with `grim`; if the dialog is not in view, bring it in as `in-game-check` says for a black window. Click its OK with `games/big-walk/tools/click.sh`. It only concerns the throwaway prefix, which Galaxy never syncs.
- In a new prefix the dialog has come within 40 seconds, and after its OK the title screen at once. Once the first start stayed black for minutes with no dialog, and once the window stayed black after the OK until a `return`: close it and launch again (the prefix is reused), or press `return`.
- `return` passes the title screen. The main menu has Continue Game (slot 00) and Mission Select (one entry per later slot); there is no load screen. `escape` backs out.
- After Continue (wait about a minute), `i` opens the game's menu, which pauses it: `q` and `e` step through its tabs, with a second between presses. On the Collectibles tab, arrows choose a category and `return` opens its list, which `down` scrolls. Every key goes through `GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 870780 <key>`.
- Point a hub at the copy and the throwaway profile, `{"games": {"control": {"install": "<the copy>", "profile": "<the throwaway profile>"}}}`. `saves` must list Continue Game's slot and then each Mission Select entry, in its order, and `collectibles` the same count for each category as the Collectibles tab; a category's list must hold, group by group, exactly the titles `collectibles` does not list as missing.

Close with `tools/game/close.sh 870780` from a menu, then compare the three records: they show nothing changed.
