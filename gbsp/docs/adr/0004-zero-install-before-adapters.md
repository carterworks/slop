# Zero install is preferred over an adapter

[ADR 0009](0009-a-game-is-supported-in-tiers.md) changes the second sentence: reading what the game writes still comes first, but an adapter is added as a higher tier when it makes the plugin more useful.

A game plugin reads what the game already writes to disk, such as saves, before it asks the player to install an adapter. An adapter exists only when the game exposes nothing usable on its own. Cyberpunk 2077 has no adapter for this reason, although Cyber Engine Tweaks could have supplied live state.

## Consequences

State is only as fresh as the game's last write. Cyberpunk's position and quest log update when the game saves, not continuously.
