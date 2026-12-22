# A game is supported in tiers

A game plugin offers a player up to two tiers, by how much each asks of them, and keeps notes on what it could not offer. The **live tier** comes from an adapter installed in the game: the most state, about once a second. The **saves tier** comes from files the game writes anyway, with nothing installed: less state, as old as the last save. A plugin aims at both, and a player who does not want a mod in their game still gets the saves tier. For a tier that is not built, and for a game where neither works, `games/<id>/NOTES.md` records what was tried, why it did not work and what someone might try next.

This replaces the reading of [ADR 0004](0004-zero-install-before-adapters.md) under which an adapter exists only when the game exposes nothing usable on its own. Reading what the game already writes still comes first, since it costs the player nothing, but it is the lower tier and not the stopping point: an adapter is added when it makes the plugin more useful to someone playing.

## Considered Options

- **One best source per game**: rejected. It forces a choice between players who will not install a mod and players who want live state, and it left games on a stale saves tier because zero install "was enough".
- **Drop a game that cannot be served usefully**: rejected in part. Nothing is served for such a game, but the work is kept as notes, so the next attempt starts from what was learned and not from nothing.

## Consequences

A plugin's client must work on the saves tier alone and say what the live tier would add and how to get it. Each tier must pass the test of use on its own terms: a saves tier is allowed to be less and older, not to be useless. A games folder may hold only a `NOTES.md`.
