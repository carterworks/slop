# No launcher is required

GBSP finds a game's folders through the config, or through a finder that reads one launcher's records. Steam's is the first finder and nothing depends on it: a game's declaration lists a hint per launcher that sells it, core asks the finders in turn, and the config can always set the folders instead. Games come from Steam, Epic, GOG, Battle.net, Itch and emulators, and a design that needed any one of them would shut out the rest. For the same reason a game has an install folder and a profile folder, the user profile folder it runs under, instead of a Proton prefix: the prefix is one place a profile folder can be, not something a game plugin asks for.

## Consequences

Adding a launcher is one finder in core and one hint per game, with no change to the lookup or to other games. A need that only one launcher can answer, such as a Steam launch option, is "not checked" for a game found any other way, and GBSP shows the instruction without claiming to have checked it. What a finder found describes the copy of the game it found: an install folder set in the config to somewhere else gets none of it. The second finder, GOG's, which reads Heroic's records on Linux and GOG's registry key on Windows, was added this way. A game on no launcher GBSP can read still needs its install folder in the config.
