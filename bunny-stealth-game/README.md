# bunny-stealth-game

A browser stealth game about a bunny, written in [Blood](https://github.com/anomalyco/blood). Play it at
[bunny.carter.works](https://bunny.carter.works).

Run everything in `nix develop`, which provides Blood 0.0.19, Clang and `wasm-ld`:

```sh
tools/build.sh
node tools/serve.mjs   # http://localhost:8130, and /viewer.html for the models
node tools/playtest.mjs   # the same, taping each session; N leaves a note
node tools/replay.mjs latest
blood test
```

To deploy to [bunny.carter.works](https://bunny.carter.works):

```sh
pnpm install
pnpm run deploy --stage prod
```

On NixOS, Blood needs [nix-ld](https://github.com/nix-community/nix-ld).

To update Blood, change `bloodVersion` and the hashes in `flake.nix`. The hashes are in each
release's `SHA256SUMS.txt`. Don't use `blood update`, which installs outside the flake.
