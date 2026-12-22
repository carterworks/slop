---
name: nix-module-check
description: Format, evaluate and inspect the Nix flake and NixOS module without deploying. Use after editing flake.nix or nix/*.nix, when a module option or systemd unit is wrong, when nix eval/build fails, when bumping Minecraft or Fabric versions, or before claiming a Nix change works.
---

# Nix module check

The module has one unit-level test: evaluating it and reading the rendered
unit. There is no host to deploy to, no sudo, and no devShell.

## 1. Format

```console
$ nix run nixpkgs#nixfmt -- flake.nix nix/fabric-server.nix nix/minecraft-fabric.nix
```

`nix fmt` alone has been unreliable here; nixfmt is the formatter the flake
declares.

## 2. Evaluate the module (background)

```console
$ git add <new files>   # flakes cannot see untracked paths
$ nix build .#checks.x86_64-linux.module-eval --no-link --print-out-paths
$ cat <printed path>
```

The output is the rendered unit: `ExecStart`, snapshot `OnUnitActiveSec`, the
snapshot `ExecStartPre`/`ExecStartPost` (RCON `save-all flush` + frame render),
the prune and video commands, and `map.outputDir`. Diff that against what you
intended — this is what `nixos-rebuild` would install.

## 3. Build and start the server package

```console
$ nix build .#default --no-link --print-out-paths
$ timeout 60 <path>/bin/minecraft-fabric-server -Xmx1G > /tmp/opencode/nix-smoke.log 2>&1
$ grep 'Done (' /tmp/opencode/nix-smoke.log
```

`timeout` exiting 124 means the server was still up when it was killed: that is
success. Any other failure is in `nix-smoke.log`.

## Traps that already cost time

| Symptom | Fix |
| --- | --- |
| `attribute 'max' … Did you mean map or mul?` | `lib.max`, not `builtins.max` |
| `UnsupportedClassVersionError … class file version 69.0` | a shadowed `jre` arg pulled in Java 21; keep `jrePackage ? jdk25_headless` and `lib.getExe jrePackage` |
| Fabric meta `server/json` returns a 65-byte 404 | the server jar needs the installer version: `/v2/versions/loader/<mc>/<loader>/<installer>/server/jar`; libraries come from `/profile/json` |
| nixpkgs attr "did you mean fabric-26_1" | versions are escaped with underscores: `fabric-26_1` |
| `nix search nixpkgs <term>` hangs | it walks every `legacyPackages` attr; use `nix eval --raw nixpkgs#<attr>` or grep `$(nix eval --raw nixpkgs#path)` |
| `builtins.getFlake` fails on a local path | add `--impure` |
| `nix build` ignores a file you just created | flakes only see tracked files: `git add` it first |
| anything touching ZFS or systemd | no passwordless sudo: stub `zfs`/`systemctl` on `PATH`, never test against the real pool |

## Version bumps

Minecraft, loader and library hashes are pinned in `nix/fabric-server.nix`.
Take libraries and hashes from
`https://meta.fabricmc.net/v2/versions/loader/<mc>/<loader>/profile/json` and
the vanilla jar from `https://piston-meta.mojang.com/`. Remember
`net.fabricmc:intermediary` — the installer adds it implicitly, the flake must
pin it explicitly. Update the version strings in `flake.nix`'s description and
the README at the same time.
