# Big Walk's adapter

A BepInEx 6 (IL2CPP) plugin. It builds without the game:

```sh
nix develop .#big-walk -c dotnet build games/big-walk/adapter -c Release
```

writes `dist/gbsp-big-walk.dll`, which the hub carries. `nix build .#big-walk-adapter` builds the same file, byte for byte, in the Nix sandbox, and the flake's hub carries that one.

## Pinned packages

The sandbox has no network, so `nuget-deps.json` pins every package the build downloads by hash. After changing a version, or anything else that changes what the restore downloads, refresh it and commit it with the change:

```sh
$(nix build --no-link --print-out-paths .#big-walk-adapter.fetch-deps) games/big-walk/adapter/nuget-deps.json
```

## What it compiles against

- **BepInEx and Il2CppInterop.Runtime**, at the versions in `Directory.Build.targets`, downloaded from the sources in `NuGet.config`. They are the same files as the game's `BepInEx/core`. If the player's BepInEx changes, change the versions there and refresh the [pinned packages](#pinned-packages).
- **Declarations** in `declarations/`, one reference-only project per assembly the adapter uses from the game's `BepInEx/interop`. Il2CppInterop generates those assemblies from the game on the player's PC, so no copy of them is ever committed (ADR 0003). The declarations name only the types and members the adapter's source calls.

## Adding a declaration

When the adapter starts using something new from the game, the build fails until it is declared. Add it to the project named after the assembly that holds it, and match the game exactly. Look it up with `ilspycmd -t <type> <game>/BepInEx/interop/<assembly>.dll`.

- The same namespace, nesting, and class, struct or enum.
- The member on the type that really declares it: `transform` belongs on `Component`, not on the class you called it on.
- Field or property, static or instance, and the same parameter and return types.
- Enum members the adapter uses, with their values.
- Bodies are `=> throw null` or `{ }`. They never run: the build keeps only signatures. Don't use auto-properties in structs, because C# makes their getters `readonly`, which can change the code the adapter compiles to.

A declaration that does not match still compiles, then fails in the game with `MissingMethodException`, `MissingFieldException` or `TypeLoadException`. So after changing one, or after a game update, compare against the game on a PC that has it:

```sh
nix develop .#big-walk -c sh -c '
  dotnet build games/big-walk/adapter -c Release && cp games/big-walk/adapter/dist/gbsp-big-walk.dll /tmp/declared.dll
  dotnet build games/big-walk/adapter -c Release "-p:GameDir=<install folder>"
  cmp /tmp/declared.dll games/big-walk/adapter/dist/gbsp-big-walk.dll && echo same'
```

`-p:GameDir` builds against the game's own assemblies instead of the declarations. The two DLLs must be identical. The project leaves debug information and the commit out of the DLL so that they can be.
