# Game data is never committed

Names, map geometry and anything else taken from a game's files are extracted by the hub on the player's machine, from their own install, and never stored in this repo. A committed copy drifts: it misses content added by other mods, carries one language, and goes stale on every game update. It is also the publisher's data and not ours to license.

## Considered Options

- **Extract once and commit the result**: rejected for the drift above, though it would have spared players any extraction step.
- **Extract per machine with an external tool**: rejected because it adds a third-party dependency to every setup.

## Consequences

The hub has to read each game's own formats itself. For Cyberpunk 2077 that means a Go port of a Kraken decoder inside this repo.
