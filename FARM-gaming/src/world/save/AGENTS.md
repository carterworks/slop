# Save files: versions and migrations

Players keep their game in localStorage. Every change that alters what a save looks like on
disk ships with a migration, so no player ever loses a save to an update.

## What counts as a save format change

Anything that changes the JSON of `World` (`src/world/types.ts`, `src/browser/state.ts`):
adding, removing, renaming or retyping a field, changing a union's variants, moving data
between sections. `src/world/save/save.test.ts` compares today's saves against the frozen
sample for `SAVE_VERSION` and fails with a diff when they differ.

Not a format change (no migration needed): adding or removing games, ads, upgrades, admin
switches, story flags or mail templates. `reconcile` in `load.ts` brings old saves in line with
the registries on every load. Do not use `reconcile` to default a new field; that's a migration.

## How to change the save format

1. Change the types and the reducer. `pnpm test` fails with the shape diff.
2. `pnpm save:bump`: bumps `SAVE_VERSION` and adds a migration stub that throws.
3. Write the migration in `migrations.ts`. It takes the previous version's JSON (look at
   `fixtures/v<old>.json`), not the live types, and returns the next version's JSON. Keep it
   pure and self-contained: no imports from live game code, which will keep changing.
4. `pnpm save:freeze`: freezes `fixtures/v<new>.json` from `samples.ts`.
5. `pnpm test`: every older fixture must now migrate into today's shape.

## Rules

- Never edit, regenerate or delete an existing `fixtures/v*.json`. They are real saves from the
  past. `save:freeze` refuses to overwrite one and the pre-commit hook rejects changes to them.
- Never edit or delete an existing migration; old saves still run through it.
- `samples.ts` is append-only: add a new stage to cover new state instead of editing one.
- A save that can't be loaded (newer version, failed migration, damaged) starts the player fresh
  but is backed up under `farm-gaming:save:rejected` first.
