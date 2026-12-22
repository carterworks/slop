# The frame and its parts are Preact components

The frame and the shared parts ([ADR 0011](0011-clients-share-a-frame-and-its-words.md)) are one package of components in the clients' pnpm workspace, written for Preact, with [Base UI](https://base-ui.com) for the pieces that open, close and take the keyboard, and CSS modules for their styles. A client is a Preact application that composes them. The package is private, and is kept so that it could be published to npm on any day: it is ordinary React-style components, so someone else's client uses it as a dependency from Preact or from React.

The first frame was plain TypeScript that built the page by hand. That was small, but each part had to solve again what a component library gives: keeping focus, scroll and an open row across a redraw, and the keyboard and labels of tabs, lists and popups. Three more kinds of view and five more clients were about to be written on it.

The code imports `react`, and each client's build points that name at `preact/compat`. Base UI names only React as supported and has no test on Preact; a change made it work there in 2025 and it has kept working, so the package's own smoke test runs every Base UI piece it uses on Preact, and Base UI's version is pinned exactly. If Preact stops working, a client drops the alias and runs on React, with nothing else changed.

## Considered Options

- **Custom elements with no framework**, so that any page could use a part with a script tag: rejected by the owner. It was the smallest (under 2 KB of runtime against about 10 for Preact) and the easiest for a client outside this repo, but it left the keyboard and focus work to be written by hand, and a client outside this repo is expected to be a React or Preact application anyway.
- **A custom-element layer over the Preact components**, for both: rejected. Two surfaces to keep, for a reader nobody has yet.
- **Lit, Solid 2 or Svelte 5**: not chosen. Each worked in a spike; none has a library of unstyled, accessible pieces as complete as Base UI, and Solid 2 was two days old.
- **React itself**: not now. It is what Base UI tests on, and it was faster on a slowed CPU, but it is about twice the bytes (114 KB against 59 KB gzipped for the same page), and the hub's clients are read on phones.
- **Signals for state**: not in the package, which keeps to hooks so that it runs on React too. A game's own client may use them.

## Consequences

A client's page grows from about 9 KB of script, gzipped, to between 23 and 77 KB, depending on how many Base UI pieces it draws, and a list of two hundred rows that changes every second costs more of a phone's CPU than it did. So Base UI is used for what a player operates, such as tabs, the save chooser and popups, and not for every row of a long list; rows are plain components that draw again only when their own entry changed. Every client's build carries the aliases to Preact, and type checking skips Base UI's own type files, which do not agree with Preact's.

A game sets its look through the frame's named properties as before. It cannot reach a component's class names, which CSS modules make unique, so each piece carries a stable `data-part` name, and the package's styles sit in a cascade layer so a game's rule always wins.

Publishing is the owner's step: the package builds to compiled modules and one stylesheet, the `private` flag comes off, and a licence is chosen for it, since this repo's GPL would otherwise bind every client that uses it.
