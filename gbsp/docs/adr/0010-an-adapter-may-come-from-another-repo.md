# An adapter may come from another repo

Adapters GBSP's own developers write live in this repo, beside the game plugin that reads them. Two other cases are allowed. An adapter of GBSP's own that is developed in a repo of its own is pinned by hash in the flake and built by CI from that source, exactly as one in this repo is; the hub then carries it and places it on request. A mod someone else wrote and ships is never carried, downloaded or placed by GBSP: the game plugin reads the files that mod writes and lists the mod as a need, with a link and a check that only reads.

This widens [ADR 0008](0008-gbsp-ships-only-what-ci-can-build.md) from "text in the repo" to "source CI can fetch by hash and build", and leaves [ADR 0005](0005-gbsp-installs-adapter-files-on-request.md) as it is: GBSP installs only its own files, and only when the player asks.

A mod loader is the commonest case of someone else's mod. Where a game has one, an adapter is written for it. Where a game has none, the live tier may depend on a generic loader someone else ships, which gets into the game under a system library's name and then loads plugins from a folder: the player installs that loader, it is a need like any other, and GBSP's adapter is a plugin for it in a folder named for GBSP. Such a dependency is accepted only when there is no other way to a live tier.

## Considered Options

- **Vendor every adapter into this repo**: rejected. A mod with its own users, issues and releases belongs in its own repo, and copying it here forks it.
- **Install other people's mods for the player**: rejected, as before. It would make GBSP a mod manager and answerable for code it did not build.
- **Place a system-named DLL of GBSP's own in a game with no loader**: rejected. A game loads such a file only under one exact name, which cannot carry `gbsp`, so GBSP could not tell its file from another mod's, and only one file of that name can exist: installing would overwrite another mod's way in, and removing would delete it.

## Consequences

A game plugin that reads someone else's mod depends on a file layout it does not own: it names the versions of the mod it was checked against, refuses files it does not understand, and its `NOTES.md` says where the layout is described. A pinned adapter from another repo moves only when its hash in the flake moves, in a commit of its own.
