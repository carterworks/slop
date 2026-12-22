# GBSP installs adapter files itself, and only when the player asks

Until now GBSP only read a game's folders, and an adapter reached the game by hand. Fresher state needs files inside those folders, such as a settings file that makes a game save more often or a mod that writes state files, and players cannot be asked to build or copy them. So a game plugin declares its adapter files, each with where it goes in the game's install folder or profile folder, and GBSP places them.

GBSP supplies every adapter file itself, carried in its binary or generated on the player's machine, so the player never runs a build tool. It places them only when the player starts it from the gaming PC: a command today, a management UI on the host later. A page served to the LAN never can, because the hub has no sign-in. It writes only files it owns outright and never edits one the game or the player wrote. It downloads nothing: what an adapter needs but GBSP does not own, such as a mod loader, is checked for and reported to the player.

## Consequences

Removing an adapter is deleting its files, with no record of the install to keep. A step GBSP cannot do by placing a file, such as a Steam launch option, stays a written instruction with a check for whether it was done.

Big Walk's adapter is compiled, so GBSP carries it prebuilt. [ADR 0008](0008-gbsp-ships-only-what-ci-can-build.md) says how it is built without the game.

GBSP is not a mod manager: it does not install other people's mods, order them or resolve conflicts between them.
