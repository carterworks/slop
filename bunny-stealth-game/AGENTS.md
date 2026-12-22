# bunny-stealth-game

Written in Blood, which is pre-alpha and changes often. Don't write it from memory:

- Read the skill that ships with the pinned compiler:
  `$(dirname "$(readlink -f "$(command -v blood)")")/share/skill/SKILL.md`.
- `blood guide list` shows the offline topics. `blood guide ffi` covers WebAssembly.

Run `blood test` while editing, then `blood check` and `blood lint` once at the end.

Blood refuses to load a folder that contains symlinks, so `CLAUDE.md` is a file that imports this one.

When Blood itself misbehaves (a bug, a misleading message, a gap in its docs), add it to
`BLOOD_ISSUES.md` and carry on. Do not file issues upstream unless Carter explicitly asks you to. An
entry marked **ready** is not a request to file it.
