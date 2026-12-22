import type { BiomePrint, PrintLevel, PrintRecipe, PrintRoleName } from '../../core/types';

/**
 * Authoring helper for a biome's print table. Names resolve to LUT ids at module
 * load; `climb()` pads a family ladder with its darkest recipe so every slot a
 * prop can use is authored, not guessed.
 */

export interface NamedRecipe {
  name: string;
  c: PrintLevel;
  m: PrintLevel;
  y: PrintLevel;
  k?: boolean;
  hex: string;
  steps?: readonly [string, string, string, string];
}

/** Family ladder, padded with the last name so every step is explicit. */
export function climb(...names: string[]): [string, string, string, string] {
  if (names.length === 0) throw new Error('print ladder needs at least one recipe');
  const out = [...names];
  while (out.length < 4) out.push(out[out.length - 1]!);
  if (out.length > 4) throw new Error(`print ladder has ${out.length} steps; four is the contract`);
  return out as [string, string, string, string];
}

export function definePrint(
  paper: string,
  named: readonly NamedRecipe[],
  roles: Partial<Record<PrintRoleName, string>>,
): BiomePrint {
  const ids = new Map<string, number>();
  named.forEach((recipe, i) => ids.set(recipe.name, i));
  if (ids.size !== named.length) throw new Error('print table has duplicate recipe names');

  const recipes: PrintRecipe[] = named.map((recipe) => {
    const out: PrintRecipe = {
      c: recipe.c,
      m: recipe.m,
      y: recipe.y,
      hex: recipe.hex,
      name: recipe.name,
    };
    if (recipe.k) out.k = true;
    if (recipe.steps) {
      out.steps = recipe.steps.map((name) => {
        const id = ids.get(name);
        if (id === undefined) throw new Error(`print step "${name}" is not a recipe`);
        return id;
      }) as [number, number, number, number];
    }
    return out;
  });
  if (recipes.length > 64) {
    throw new Error(`print table has ${recipes.length} recipes; the LUT holds 64`);
  }

  const roleIds: Partial<Record<PrintRoleName, number>> = {};
  for (const [role, name] of Object.entries(roles) as [PrintRoleName, string][]) {
    const id = ids.get(name);
    if (id === undefined) throw new Error(`print role "${role}" points at unknown recipe "${name}"`);
    roleIds[role] = id;
  }

  // The user-facing rule, enforced at authoring time: one step moves at most one
  // coverage level per ink, so a shade step can never jump to a drastic dark patch.
  for (const recipe of recipes) {
    if (!recipe.steps) continue;
    let previous = recipe;
    for (const id of recipe.steps) {
      const next = recipes[id]!;
      if (!next.k && !previous.k) {
        for (const ink of ['c', 'm', 'y'] as const) {
          if (Math.abs(next[ink] - previous[ink]) > 1) {
            throw new Error(
              `print ladder "${named[recipes.indexOf(recipe)]?.name}" moves ${ink} by more than one level`,
            );
          }
        }
      }
      previous = next;
    }
  }

  return { paper, recipes, roles: roleIds };
}
