# Driving Animal Well

Run in `nix develop .#drive`, with the screen lock taken, against a throwaway profile (`in-game-check`). On the owner's PC the real prefix records a Proton build that is no longer installed, so `launch.sh` needs `-p`.

```sh
GBSP_SCREEN_TOKEN=<token> tools/game/launch.sh -c "AppData/LocalLow/Billy Basso" -p "Proton 11.0" 813230 ~/.cache/gbsp-drive/<who>
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 813230 space   # title screen: "continue" loads the last played slot
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 813230 c       # inventory: eggs, matches, tools, flames
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 813230 v       # map; space zooms out, the arrows pan
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 813230 z       # back; escape pauses
```

- Menus confirm with `space`, not `return`, and go back with `z`. The pause menu's options hold a picture of the keyboard controls.
- The window is narrower than the screen; `tools/game/shot.sh 813230 out.png 1` and a crop of its middle give the inventory at full size.

`GBSP_ANIMAL_WELL_SAVE=<AnimalWell.sav> GBSP_ANIMAL_WELL_EXPECT=slot=1,eggs=…,matches=…,firecrackers=…,tools=…,flames=…,stamps=… go test -run Real ./games/animal-well/save` compares a save with what the inventory screen shows.

## Marking the map and saving

On the map screen (`v`), `c` enters stamp mode (`1` and `3` change the kind, `space` places one) and `x` pencil mode (hold `space` and move to draw, `c` erases). To write the save, stand at a telephone, press `z` beside it, then `space` on "save".
