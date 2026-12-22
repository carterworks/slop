# Driving Noita

Noita (Steam app 881100) runs under `tools/game/launch.sh` with a throwaway profile; copy
`AppData/LocalLow/Nolla_Games_Noita` into it. It takes absolute pointer positions, so
`games/big-walk/tools/click.sh X Y` works. Positions are for a 3440x1440 screen, where the game
draws in the middle 2560x1440.

- **Main menu**: the first item at (1718, 694) is New Game, or Continue when a run is in progress;
  each item below is 44 px lower, so Mods is (1718, 782) without a run. A New Game first asks for
  the game mode: the normal one is at (1328, 500).
- **Mods menu**: the first visit asks to accept a disclaimer, Ok at (1668, 778). The toggle for
  unsafe mods is at the right, (2732, 412), and asks again, Yes at (1652, 778). A mod's name in the
  list turns it on; this rewrites `save00/mod_config.xml` at once, while `save_shared/config.xml`
  is written only when the game closes. Return is at (590, 1358).
- **In a run**: `tab` opens the inventory. `escape` pauses; the pause menu has Progress at
  (1716, 1014), the only way to the Progress screen, and Save & Quit at (1716, 1234), which closes
  the game outright and writes a session file into `stats/sessions`.
- The Progress screen shows perks, spells and enemies with counts at the top of each list; hover a
  slot for its tooltip. Return is at (656, 1358).
- `tools/game/close.sh` kills the game without saving: a run continued and then closed that way
  goes back to its last save, which the game makes at Save & Quit.

The adapter is a mod the game loads itself from `mods/gbsp` in the install folder, so it loads in a throwaway profile too, from files shared with the owner's game. Check it there, and remove it afterwards with `gbsp adapter remove noita` unless the owner wants it.
