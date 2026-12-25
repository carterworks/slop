# Babesia

Run everything in `nix develop`. The `blood` skill is at `share/blood/skill` next to the toolchain's
`bin`; read it before you write Blood.

| Command | What it does |
| --- | --- |
| `blood check` | Type-checks |
| `blood test` | Runs `babesia_tests.blood` |
| `blood build babesia.main --dev -o babesia` | Builds for development |
| `nix build .#checks.x86_64-linux.zfs` | Presses the real buttons on a ZFS pool in a virtual machine |
| `babesia PATH --render STEP…` | Drives the window without a display and takes pictures, see `shots.blood` |

`babesia.main` does everything. The package puts `babesia.cli` in front of it, which answers a local
`--time` by itself and starts `libexec/babesia/window` for the rest. Build it with
`BABESIA_NO_WINDOW=1`, or it loads the window's libraries too.

`babesia.probe` is the helper for other machines: static, for any x86-64, and it speaks the format
in `wire.blood`. Its file name there holds its own checksum, so the two sides always match. To try it
from a checkout, build it to `share/probe-x86_64`, which Git ignores:

```sh
BABESIA_STATIC=1 BLOOD_CPU=-march=x86-64 blood build babesia.probe --release -o share/probe-x86_64
```

## Rules

- **Never change a real pool to test something.** `--render` refuses changes until the step
  `changes`; only `nix/vm.py` uses it. Every change goes through `Action` and its confirmation.
- **Look at a picture after a change to the UI.** `nix/vm.py` clicks at fixed points, so a control
  that moves breaks it.
- `dots.blood` moves the dots, `flow.blood` says where they belong. A view describes itself as shapes
  with keys; dots go to the shape with the same key, then to its parent or children. Text and
  buttons stay with the UI library, and lines are cut where a name stands.
- The UI library has no custom materials on Linux, so `native/dots.c` draws all dots and lines in one
  call at the end of its render pass (`--wrap` in `nix/clang.nix`). After an update of `ui`, check
  that `babesia_dots_ready` still returns 1.
- The window sleeps once every dot rests, so nothing may move forever, also not beside the pointer.
- To film: `--render film STEP…` writes every frame to stdout as raw 2880×1800 BGRA, 60 per second.
  Its steps `glide`, `pull` and `wait` take time, see `shots.blood`.
- Blood runs one task per CPU, however many you fork, and slow file system calls hold their place.
  `native/threads.c` lifts that for the scan's extra threads by setting `BLOOD_THREADS`; the static
  probe gets it from the command that starts it. Code that computes must pick its own thread count.
- While `History` is open, `App.files` is its map and the live one waits in `history.map`. Anything
  that starts another scan has to leave the history first, as `App.read` does.
- Shell scripts in the code are raw strings (`r#"…"#`). Others interpolate `$`.
- Black, blue lines, blue dots. Amber only marks what can go and what needs care. No red.
