# For coding agents

Before changing anything, read these two files in full:

- [GLOSSARY.md](GLOSSARY.md): the words to use, and the words to avoid.
- [CONTRIBUTING.md](CONTRIBUTING.md): the rules, the layout and the steps for adding a game plugin.

Make each game's client look like its game: take its colours, type and shapes from the game's own interface, so the page reads as part of that game. Take the style, not the layout: a game's interface is made for one big screen, and a client must work on a phone first.

## How to work here

- **Read without asking.** A game's files, saves and own screens, and a launcher's records, are yours to read whenever the work needs them. The exception is anything that holds a sign-in, such as a game's `user.gls` or a launcher's `auth.json` and `user.json`: never open those.
- **Make implementation calls yourself**, and say in a line what you chose. Ask the owner only about a choice that changes what a player gets or that is hard to undo.
- **A game plugin is done when it helps someone while they play.** For each thing it shows, name the moment a player would look at the second screen for it instead of pausing, opening a menu or leaving the game for a wiki, a map or their notes. If you cannot, it is not done, whatever the tests say. When what can be read from a game cannot pass, say so plainly: that is a finding, not a game plugin to finish. The `add-game-plugin` skill has the questions to ask.
- **A second screen shows what the game shows, sooner; it does not play the game for the player.** Show what the player could see or look up in the game at that moment, kept in view or put together. Do not show what the game withholds: where an unfound secret is, what a shop holds before the player has reached it, what a choice will lead to. When in doubt, ask whether the game would count it as knowing more than the player does.
- **Check your work in the real game.** You may launch a game and install its adapter on the gaming PC without asking. The `in-game-check` skill says how and what care to take.
- **Look at the game before drawing its client.** The `game-ui-reference` skill says how to capture a game's screens and use them.
- **Keep lasting guidance in the repo.** When the owner tells you how to work, write it here or in a skill in the same change, not in a memory of your own that the next agent cannot read.

## Working as a team

Large work runs as a small hierarchy, and each level keeps to its job.

- **The orchestrator** plans, writes the briefs, keeps the shared rules and skills right, merges the branches and reports to the owner. It does not implement.
- **A lead** owns one deliverable, such as one game plugin, from survey to in-game check. It works in its own git worktree, on a branch named `game/<id>`, and may start sub-agents of its own.
- **A worker** does one scoped piece for a lead.

Rules for every level:

- Give each agent one focused deliverable, the paths it owns and what is out of scope. A brief that needs numbered sections for unrelated things is two agents.
- An agent sees only its brief: pass on the rules that matter, and point it at this file and the skills.
- Use Opus for implementation and review and Haiku for exploration. Use a Fable sub-agent only when the owner asks for one by name.
- Agents working at once must not share a checkout unless their folders do not overlap and each stages its own files by path.
- **Some things cannot be shared.** The screen shows one game at a time: take the screen lock before launching a game, and keep the token it prints to yourself (`in-game-check`). Use only the ports your brief gives you. A game's saves are the owner's: the game runs against a throwaway copy unless the owner named a test save.
- **Write down what trips you up, before you report.** If something cost you time and would cost the next agent the same, put it where it will be met: a test when code can catch it; otherwise a line in the skill it belongs to, or here, or, for a fact about one game, in its `NOTES.md` or `tools/README.md`. A lesson that lives only in your report is lost.
- **Work is reviewed by an agent that wrote none of it**, with the `review` skill: a lead's before it reports, and a branch that touches what several game plugins share before the orchestrator merges it. The checks hold what a machine can; the review is for the rest.
- **Commit each piece that builds and passes before starting the next.** A run can be stopped at any moment, and what is not committed is lost with it. The pre-commit hook runs the gate's fast stage; run `./check full` before you report work as done (CONTRIBUTING, "Tests").
- Report what you did, what you verified and how, what you could not do, and the commits. Say "I saw" for what you checked and "I believe" for the rest.

## Skills

Procedures live in [.agents/skills](.agents/skills), one folder each, and are the same for every game; what is specific to one game is in its `games/<id>/tools/README.md` and `NOTES.md`:

- `add-game-plugin`: the order of work for a new game plugin, and what went wrong on earlier ones.
- `in-game-check`: check a game plugin against the real game.
- `game-ui-reference`: capture a game's screens, match a client to them, and compare the hub's documents with them.
- `windows-under-wine`: run the Windows tests and the Windows hub on Linux.
- `review`: what to read a change for, beyond what the checks hold.
