---
name: add-game-plugin
description: The order of work for adding a game to GBSP, from surveying the installed game to checking the finished game plugin in it, with what went wrong on earlier games. Use when starting a new game plugin, or when adding a document, a client view or an adapter to an existing one.
---

# Adding a game plugin

`CONTRIBUTING.md` has the rules and the files to create; this is the order to work in and the mistakes made once already. `games/demo` is the game plugin to copy. The game named after each lesson below has the detail in its `NOTES.md`.

## 1. Survey the game, reading only

1. **Where it is**: the install folder and the profile folder (under Proton, `<library>/steamapps/compatdata/<appid>/pfx/drive_c/users/steamuser/`). Saves sit under `AppData/LocalLow`, `AppData/Local`, `AppData/Roaming`, `Documents`, `Saved Games` or the install folder.
2. **What engine**: Unity has a `*_Data` folder (IL2CPP with `GameAssembly.dll`, Mono with `*_Data/Managed/Assembly-CSharp.dll`); Unreal has `Engine/`, `.pak` files and `GVAS` saves; Godot has a `.pck`.
3. **What it writes**: saves (how many, how often, which change in play), logs, settings. Sniff a file with `file` and its first bytes; never print a save's contents into your report.
4. **What others know**: save editors, map trackers, modding docs, searched by the game's title only, with nothing about this PC or its owner. An open editor proves a file can be read: learn the layout from it, write your own reader, and keep the licence beside any code you port.
5. **What protects it**: anti-cheat rules out an adapter inside the game. Check activation limits and cloud saves before the first launch (`in-game-check`, "Before a game's first launch").

Lessons from earlier surveys:

- A readable file may not be the record behind the game's screen: compare its counts with the screen before serving it (Noita).
- Find out in the game when a file is written before naming what it holds; one said to be written when a run ends was also written at each save and quit (Noita).
- To learn when a file is written, or where a field no screen shows lives, copy the file in a loop each time its modification time changes, in a throwaway profile, make one change in the game, and diff. Say which actions you tried (Animal Well, Big Walk).
- A quit dialog that says progress was saved is no evidence of when (Big Walk).
- In an undocumented binary save, search for numbers the game's menus show as 32-bit integers, then check the layout parses every save to its last byte (Control).
- An open editor's offsets are a guide, not ground truth: for each, find a rule the real data must meet and put it in the real-game test (Animal Well).
- An encrypted save may have a plain-text header, and its cipher may be public in a "save resigner" or "save decryptor" rather than an editor (Death Stranding).
- Check that a save uses the engine's type system before reading the type system: diff two saves for type hashes or field names (Death Stranding).
- An IL2CPP Unity game's enums name a save's numbers; BepInEx's interop assemblies hold them once it has run (Big Walk).
- Learn a mod loader's scripting interface from a probe mod inside the running game before writing the adapter (Cyberpunk 2077).
- A save that lists only what is done is not a checklist: find where the game keeps what exists. In a Unity game, the asset or scene object an adapter reads at run time is in the bundle the game loads it from (Big Walk).
- An IL2CPP game's metadata may be a version no open tool reads yet. Its header gives each section's offset, size and count, so record sizes can be checked rather than assumed, and names and enum constants read from that alone; field types need `GameAssembly.dll` (Big Walk).
- To learn whether a game saves at each piece of progress, find the cheapest progress keys can make, such as a first walk in a save that has never walked, and watch the file (Big Walk).

## 2. Choose what to show and how to get it

Choose what a player would glance at beside the game: a map with where they are, a quest log, a build, an inventory, a checklist. For each, name the game's screen that shows it: that is the ground truth and the look the client takes.

Aim at both tiers (`CONTRIBUTING.md`, "Tiers"). Start with the saves tier, which costs the player nothing. Then ask what an adapter would add, since live state is usually what makes the page worth keeping open, and take the lowest rung that gives it (rule 6). If a mod someone else ships already writes what you need, read its files and list it as a need. If the best source is unreadable, look for another before lowering the aim. Never serve a guess, and never pad a game plugin with what is merely readable (step 8).

## 3. The hub side

Write the failing test first, with made-up files in the real layout from a writer beside the tests, as `games/cyberpunk-2077/save/savetest` does. Mistakes made once already:

- **Untrusted lengths**: bound every length, count and offset by the bytes left, cap nesting, refuse a repeating reference, and copy the damage tests in `games/cyberpunk-2077/save/character_test.go`. Fuzz each parser for a minute and watch the execs per second; when a size or checksum guards the whole file, fuzz what is behind it on its own (Animal Well).
- **Count what you drop**, and fail the real-game test when more than a small share is unnamed: a reader lost a whole expansion's quests silently.
- **A missing field may mean its default**, such as an enum's first member.
- **A label the tables leave empty may be on a screen**: search the game's decompressed UI resources for the label's text key, and join it to the tables by the shape of the screen, checked against all of the real data (Cyberpunk's perk tiers). A field that shares a name with a stat may not share its meaning: check before joining on names.
- **A join must fit**: when a save and the game's tables disagree, serve nothing from the join, with a field such as `treesUnavailable` saying why.
- **Locks**: one per slow thing, so one document never waits on another's first read, and remember a failure for a while.
- **Ask twice at once**: the tests' helper that GETs a document or tile sends the same request at the same moment on a second connection and drains it, with `coretest.GetTwice`, so that `go test -race` catches a reader whose lock is missing; one request at a time never shows it. A test of the reply that starts a build asks once, since the second request can see that build end first (Deep Rock Galactic).
- **Voice and language**: wording differs by the character's voice or gender and by language; read both from the save and the settings.
- **Write a file back to prove it was read whole**, where the format allows (Deep Rock Galactic).
- **A release Unity build strips its type trees**: find a script's objects through its `MonoScript`, read only the engine's own classes by their fixed layouts, pin the script fields you rely on to the metadata's field lists so an update that changes them is refused, and find what a layout cannot reach by its shape, checked to match exactly one place (Big Walk).

A save's metadata can hold the player's account name, which is never read or served. A real-game test runs with an empty cache.

## 4. The client

Follow `game-ui-reference`, and build the client from the frame: read `clients/frame/README.md` and copy the demo's client, `games/demo/client`.

- A new word in the glossary's "Views" goes into `clients/frame/src/views.ts` too, in the same order; the frame's smoke test compares them.
- Give a view to a shared part when one fits; write a view's own drawing only for what no part does. When a second game needs a view or a part the frame lacks, add it to the frame, not to the client, and run the frame's `pnpm smoke` as well as the client's: every client is built from it.
- Smoke checks check behaviour (what a filter shows, what opens, which save was asked for), with canned replies shaped like the hub's, failures included.

## 5. An adapter, only if the files are not enough

Prefer a script the game runs as text. Every adapter file's path has an element starting with `gbsp`; anything else the player must do is a need whose check only reads. A compiled adapter builds from text in the repo with no game present (ADR 0008).

## 6. Wire it in

Follow `CONTRIBUTING.md`, "Adding a game plugin". Run `./check full`, which runs every check CI does on Linux. A test fails for a built-in game with no `Checked` date, and the check (step 7) needs a hub that serves the game. So commit the rest first, then add `Game` to the hub's list without committing it, run the check with a hub built from the working tree, and once the check passes commit that entry with its `Checked` date, in a commit of their own.

## 7. Check it in the game

Follow `in-game-check`. A difference between a document and the game's screen is a bug until shown otherwise.

## 8. Is it useful?

A game plugin is done when it helps someone while they play. For each thing the client shows, answer in your report:

1. **The moment**: "While the player is ..., they look at the second screen to see ...", during play, not afterwards or at the load screen.
2. **What it replaces**: which menu, wiki, map or notes. If the game shows it one key away, the page must add something: staying in view, joining what the game spreads over several screens, or answering what the game does not.
3. **How fresh it is**: how often the game saves, and whether that is fresh enough for the moment.
4. **Would you keep it open** on a phone beside the game?

A list of saves, a count the player cannot act on, or a copy of the load screen does not pass. When nothing readable passes, report what would be needed and let the orchestrator decide: that is a real result.

## 9. Have it reviewed

Have an Opus sub-agent that did not write the code review it with the `review` skill. For a game plugin, ask it also to attack the parsers (fuzzing included) and to look for answers that could be wrong and not refused.

## 10. Write down what you learned

Write `games/<id>/NOTES.md` with a heading for each tier: what it serves and how, or what you tried, why it failed and what to try next, even when nothing worked. Add the game's copy protection, with the date. A game's facts go in its `NOTES.md` (files and tiers) or `tools/README.md` (driving and checking it); general lessons go in step 1 or 3 here, or in the matching skill.
