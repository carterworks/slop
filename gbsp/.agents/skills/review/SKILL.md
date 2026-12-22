---
name: review
description: Review a change to GBSP for what its checks cannot hold - game data, what a second screen may show, the order of sources, values written into code, care with a game's folders, tests that prove nothing, prose that will drift. Use before a lead reports, before a branch is merged, and on a pull request.
---

# Reviewing a change

The checks hold every rule a machine can hold ([CONTRIBUTING.md](../../../CONTRIBUTING.md), "Tests"). A review is for the rest: the rules that need someone to read the change and think about the game.

- **The reviewer wrote none of it.** A lead starts an Opus sub-agent for this before it reports; the orchestrator does the same before merging work that touches what several game plugins share.
- **Give the reviewer the change and the rules, not the author's conclusions**: the diff against the branch it will merge into, [AGENTS.md](../../../AGENTS.md), `CONTRIBUTING.md`, [GLOSSARY.md](../../../GLOSSARY.md) and this file. A reviewer told what the author found tends to find the same.
- **Run the checks first**, on the change merged into its target, not on the branch alone. A review of a change that fails them is wasted.
- **Read the whole diff**, then the files around it as far as each question below needs.

## What to read for

Ask each of the change, and answer with a place in the diff or "does not apply".

**The game's data**

- Is anything here taken from a game's files: a name, a text, an identifier, a number from a table, a picture, a piece of a save? Look in tests, fixtures, comments, notes and commit messages as well as code. Made-up data reads as made up; data that is oddly specific is the game's until shown otherwise. On the gaming PC, run the listing of served game data that `CONTRIBUTING.md` names under "Tests", and read each line it gives for the branch.
- Is a value of the game's written into code where it could be read when the hub runs, or found by a rule in the shape of the data? Was that rule checked against all of the real data, and does it refuse what does not fit?
- Is anything personal shown, logged, served or committed: an account name, a Steam id, a join code, a local path? Does a message meant for the player carry raw error text?

**What the player gets**

- For each thing the change shows: at what moment would a player look at the second screen for it? If there is none, it is not done.
- Does it show anything the game withholds at that moment: where an unfound thing is, what a shop will offer, what a choice leads to?
- Does it work on the saves tier alone, say how old what it shows is, and say what the live tier would add?
- Is each view named with the glossary's word for what it shows, and drawn by a shared part where one fits? Does the page still read as part of its game, on a phone?

**Care with the game and the PC**

- Was what the game writes anyway read before an adapter was added, and a settings file tried before a script, a script before a compiled mod?
- Does anything write outside a cache folder or a `gbsp`-named path? Does a need's check only read, and say "not checked" when it cannot tell? Is any step done for the player that should be told to them?
- Is someone else's mod carried, downloaded or placed? Is any launcher required?
- Does the reader expect a half-written file, a folder that is not there yet, a save from a newer game? Is what it keeps between requests guarded by a lock, and its cache keyed so a game update makes it stale?
- Does the adapter write each state file whole, about once a second, and open no socket?

**Tests**

- Does each test fail without the change? A test that restates the code, or passes against a mock of the thing it tests, proves nothing: ask for one that serves the real handler over made-up folders.
- Does any test read or write outside a temporary folder?
- Was a change in behaviour checked in the real game by the game's owner, and does the `Checked` date move only in a commit of its own, after that check?

**Prose and history**

- Are the glossary's words used, and none of its words to avoid?
- Does each comment give a reason the code cannot show? Does any Markdown repeat what the code says, count what will change, or tell how the code got here? Is a decision that is hard to undo recorded in `docs/adr/`?
- Is each commit one change with a one-sentence message, and does each pass the checks on its own?
- Did the author write down what tripped them up, where the next person will meet it?

## Reporting

List findings with the worst first. For each: the file and line, the rule and where it is stated, and what would put it right. Say "I saw" for what you checked and "I believe" for the rest, and say which questions you could not answer and why. A review that finds nothing says what it read.

The author fixes each finding or answers it in the report; a finding is never dropped in silence.
