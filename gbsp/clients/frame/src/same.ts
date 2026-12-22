import { isValidElement } from "react";

// Whether two descriptions draw the same, so a row draws again only when its own entry changed. An
// icon is compared by its component and props, since a game makes a new one each time, and never
// through JSON: a drawn element points back at its parent.
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (isValidElement(a) && isValidElement(b)) {
    const [x, y] = [a, b] as unknown as { type: unknown; key: unknown; props: unknown }[];
    return x!.type === y!.type && x!.key === y!.key && same(x!.props, y!.props);
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [ka, kb] = [Object.keys(a), Object.keys(b)];
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
