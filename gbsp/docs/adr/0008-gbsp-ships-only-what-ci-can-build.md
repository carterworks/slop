# GBSP ships only what CI can build from text in the repo

[ADR 0010](0010-an-adapter-may-come-from-another-repo.md) widens "text in the repo" to source CI can fetch by hash and build.

Every file GBSP carries, adapter files included, is built by CI from source in the repo and public packages. No built adapter is committed, and none is taken from a machine that happens to have the game. A binary only its author can build cannot be checked by anyone else, and GBSP places adapter files inside players' games.

An adapter that must be compiled against a game's code is compiled against declarations instead: hand-written source naming only the types and members the adapter calls. A compiler needs no more than that, so the build needs no game, and with the debug information and commit left out of the output, two builds of the same source give the same file. Big Walk's adapter builds this way and comes out byte for byte the same as a build against the game's own assemblies. An adapter that cannot be built without the game is not shipped: it stays with its author, and the game plugin lists it as a need, which GBSP checks for and links to.

This also sets the order in which to look for an adapter (ADR 0004): a settings file GBSP writes, then a script the game's mod loader runs as text, and a compiled mod last, since only the last needs any of this.

## Considered Options

- **Commit the built adapter**: rejected. It makes git a store of binaries that reviewers cannot reproduce.
- **A release file built by the game's owner, pinned by hash**: rejected. It keeps binaries out of git but they are no easier to check.
- **Never ship an adapter; leave all of them to mod sites**: rejected. A game that needs an adapter would always cost the player extra steps and code nobody on the project reviewed, and those are often the games best suited to a second screen.

## Consequences

Declarations can fall out of step with a game: a wrong one still compiles, then fails in the game. Only the game's owner can catch that, by building against the real game and comparing the two files, after a game update or a changed declaration. The flake builds each adapter in the Nix sandbox, with its packages pinned by hash, and puts it in the hub; CI publishes the hubs for Linux and Windows built that way. A hub built with plain `go build` still does not run an adapter's toolchain, and carries an adapter only if it was built first.
