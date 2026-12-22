# Blood issues

Problems we hit with Blood itself, newest first. The good ones get reported at
<https://github.com/anomalyco/blood/issues>.

Add an entry as soon as you hit something, even if you found a workaround. Status is one of:

- **new**: written down, not yet reduced or checked against upstream
- **ready**: small reproduction, still happens on the latest release, no upstream issue found
- **reported**: add the link
- **fixed**: add the version, and remove our workaround
- **dropped**: our mistake or not worth reporting; say why

Agents do not file issues unless Carter explicitly asks. Security problems go through Blood's
[private process](https://github.com/anomalyco/blood/blob/HEAD/.github/SECURITY.md), not a public
issue.

```md
## Short title

- Status: new
- Seen: YYYY-MM-DD, output of `blood --version`, platform, `clang --version` if building
- Reproduce: smallest program or commands
- Expected:
- Actual: exact message
- Workaround:
```

---

## A large struct `const` type-checks, then can't be used natively

- Status: new
- Seen: 2026-12-22, blood 0.0.19 (#5e13f0cd, store vintage #c0ae8ad1), Linux x86_64
- Reproduce: a `@repr(C) @derive(Copy)` struct with several `[T; N]` fields totalling a few MB, a
  `const` of it built from `[X; N]` repeats, and a test calling `Vec.filled<S>(1, THE_CONST)`. Each
  field alone works, up to about a million elements.
- Expected: it builds, or `blood check` names the limit.
- Actual: `blood check` passes; `blood test` says `[lower] rejected emit: const did not bake for its
  direct unit`.
- Workaround: the host allocates zeroed memory and an `init` export fills it in.

## A symlink in the package folder stops every command

- Status: ready
- Seen: 2026-12-22, blood 0.0.19 (#5e13f0cd, store vintage #c0ae8ad1), Linux x86_64
- Reproduce: `blood new repro && cd repro && ln -s AGENTS.md CLAUDE.md && blood check`
- Expected: symlinks that aren't `.blood` files are ignored. `CLAUDE.md -> AGENTS.md` is common, and
  `blood new` creates the `AGENTS.md`.
- Actual: `error: CLAUDE.md: is a symbolic link, and a load reads only a package's own regular files`.
  `lint`, `test`, `run` and `build` refuse too.
- Workaround: `CLAUDE.md` is a regular file containing `@AGENTS.md`.

## On NixOS, linking skips the Clang wrapper on the PATH

- Status: new. Find out how Blood picks the `clang` it runs before reporting.
- Seen: 2026-12-22, blood 0.0.19 (#5e13f0cd, store vintage #c0ae8ad1), NixOS x86_64, clang 21.1.8
- Reproduce: in a Nix shell with wrapped `clang` and `lld`, and without `BLOOD_CC` or
  `BLOOD_DIRECT_LD`: `blood new repro && cd repro && blood test`
- Expected: Blood links with the `clang` that is first on the PATH.
- Actual: `ld.lld: error: cannot open crtn.o: No such file or directory`. With only
  `BLOOD_DIRECT_LD=0`, the same happens for `Scrt1.o`, `crti.o` and `-lgcc`.
- Workaround: `flake.nix` sets `BLOOD_CC` to the wrapper's full path and `BLOOD_DIRECT_LD=0`.

## A patched `blood` binary blames the std-store

- Status: new. The strictness may be deliberate, so the request would be a clearer message.
- Seen: 2026-12-22, blood 0.0.19 (#5e13f0cd, store vintage #c0ae8ad1), NixOS x86_64
- Reproduce: run `patchelf --set-interpreter` on the released `blood`, as Nix's `autoPatchelfHook`
  does, then `blood test` in a new package
- Expected: it works, or the message says that the `blood` binary was modified.
- Actual: `the K2 sysroot manifest does not match this compiler at byte 0: another compiler's format
  or a damaged copy`. The store is intact; the unmodified binary reads it.
- Workaround: `flake.nix` leaves the binary untouched, so NixOS needs nix-ld.
