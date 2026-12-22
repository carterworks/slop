# Game plugins are compiled into the hub

[ADR 0006](0006-a-game-plugin-gives-core-data-not-routes.md) narrows "owns everything under its own URL prefix" to the names of its documents.

Each game plugin's hub-side code is a Go package in this repo, built into the one hub binary, and owns everything under its own URL prefix. We want outside contributions without running a registry, and a single small binary with no plugin protocol to maintain. A game plugin written outside this repo runs as its own program, with the hub forwarding that plugin's prefix to it.

## Considered Options

- **WebAssembly modules**: rejected. A game plugin reads game folders, parses saves and serves pages, which a sandbox makes awkward, and the runtime would be the hub's first dependency outside the standard library.
- **Every game plugin as a separate program**: rejected as the default. It allows any language but costs a process per game and a protocol before a second author exists.

## Consequences

Adding a game means rebuilding the hub, and compiled-in plugin code runs with full trust, so review happens in the pull request.
