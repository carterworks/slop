# Coppermind

Run everything in `nix develop`. The `blood` skill is at `share/blood/skill` next to the toolchain's
`bin`; read it before you write Blood. The version is pinned in `nix/blood.nix` and `package.blood`.

| Command | What it does |
| --- | --- |
| `blood check` | Type-checks |
| `blood test` | Runs `src/*_tests.blood` |
| `blood lint` | Only advice may be left, no warnings |
| `tests/live.sh` | Runs the real server and command, with a file of 1 GiB. Needs `blood check` to pass |
| `nix build --no-link` | Builds the package. A `result` link in the folder stops Blood from loading it |
| `blood run coppermind.main --dev -- serve --dir /tmp/try` | Tries it out |

`server.blood` accepts, `conn.blood` moves bytes, `api.blood` decides, `library.blood` keeps the files,
`pages.blood` draws, `client.blood` is the command.

## Rules

- **Never test against `~/Coppermind`.** Always give `--dir` a throwaway folder.
- **Uploaded files are hostile.** Names go through `clean_name` before they touch a path, and bytes go
  out by `delivery`. Anything that parses a file runs in the child process of `render.blood`: a Blood
  trap ends the whole process.
- **No assets beside the program.** Pages are `html"…"` templates, and the style sheet, script and icon
  are strings in `assets.blood`. Pages work without the script, apart from uploading and copying.
- The page policy allows no inline scripts or styles, so no `style` attributes: use a class.
- `pkg/http` in Blood 0.0.28 parses requests, but its server holds whole bodies in memory and can't
  send a file with its length. `conn.blood` replaces that part. After an update of Blood, see whether
  `BodyPlan.Spool` works and `conn.blood` can go.
- One thread per connection, and the library behind one lock. Don't read bodies or render while
  holding it.
- Write a record before moving its file into `Files/`, or a restart takes the file for a new one.
- Look at the pages after a change, at 390 and 1280 pixels wide, light and dark.
