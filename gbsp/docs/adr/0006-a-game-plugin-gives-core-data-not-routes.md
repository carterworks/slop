# A game plugin gives core data, not routes

A game plugin's hub side is a declaration and, only when the game's files need parsing, a reader. The declaration names the state files to serve as written; the reader turns files into documents. Core does all the serving: the routes, the methods, the headers, the error replies and the tiles. A game plugin no longer hands core an HTTP handler. GBSP is meant to cover many games written by many people, and a handler per game meant reviewing each one's HTTP surface and living with each one's habits. With this, every game behaves the same way over HTTP, a fault in one reader cannot take down the hub or another game, and a game whose adapter writes ready-made JSON needs no Go beyond its declaration.

## Considered Options

- **Keep the handler as an escape hatch beside the declaration**: rejected. The escape hatch would be the path of least resistance, and the uniform behaviour would hold only for the games that chose it. A game plugin that truly needs its own routes can run as a program of its own behind its prefix.
- **Readers in a WebAssembly sandbox**: deferred. A reader still runs with the hub's full rights and is trusted by review. Its shape, files in and documents out with no routes, is what a sandbox would need, so moving later does not change the contract.

## Consequences

A game plugin cannot answer anything but `GET`, cannot set its own headers or status codes, and cannot stream. A reply core has no form for means adding one to core for every game, not working around it in one. ADR 0001's "owns everything under its own URL prefix" now means the names of its documents, not its handler.
