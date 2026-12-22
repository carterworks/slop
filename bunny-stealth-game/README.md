# bunny-stealth-game

A browser stealth game about a bunny, written in [Blood](https://github.com/anomalyco/blood). There
is no game yet, only the toolchain and the package that `blood new` makes.

Run everything in `nix develop`, which provides Blood 0.0.19, Clang and `wasm-ld`:

```sh
blood test
blood run
blood build bunny.main --target wasm32-unknown-unknown -o bunny.wasm
```

On NixOS, Blood needs [nix-ld](https://github.com/nix-community/nix-ld).

To update Blood, change `bloodVersion` and the hashes in `flake.nix`. The hashes are in each
release's `SHA256SUMS.txt`. Don't use `blood update`, which installs outside the flake.
