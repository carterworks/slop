import type { CharacterDescription, Perk as Shown, Step, Trait } from "@gbsp/frame/character";
import { level, played, spaced } from "./format";
import type { CharacterReply, Perk, Tree } from "./types";

const capital = (text: string) => text.replace(/^./, (c) => c.toUpperCase());
// The hub's messages are fragments: no capital, no full stop.
const sentence = (text: string) => capital(text).replace(/[^.!?]$/, "$&.");
// A name that resolves to nothing leaves the stat's own id, which still tells the trees apart.
const label = (tree: Tree) => tree.name || tree.attribute;
const ownsAny = (tree: Tree) => tree.tiers.some((tier) => tier.perks.some((perk) => perk.rank > 0));

// A perk that hangs off two small perks sits between their branches; naming the branches says where.
function joins(tree: Tree, perk: Perk): string {
  const perks = new Map(tree.tiers.flatMap((tier) => tier.perks).map((p) => [p.id, p]));
  const branchOf = (id: string) => {
    const required = perks.get(id);
    if (!required || required.large) return required?.name;
    return required.requires.map((r) => perks.get(r)).find((p) => p?.large)?.name ?? required.name;
  };
  const names = [...new Set(perk.requires.map(branchOf).filter((name) => name !== undefined))];
  return names.length > 0 ? `Joins ${names.join(" and ")}` : "";
}

function steps(tree: Tree): Step[] {
  return tree.tiers.map((tier, index) => {
    const locked = tree.level < tier.requires;
    const needs = `Requires ${label(tree)} ${tier.requires}`;
    const shown = (perk: Perk): Shown => {
      const state = perk.rank > 0 ? "owned" : locked ? "locked" : "open";
      const about = state === "locked" ? `Locked: requires ${label(tree)} ${tier.requires}` : state === "owned" ? "Owned" : "Not owned";
      return { id: perk.id, name: perk.name, rank: perk.rank, max: perk.maxRank, state, large: perk.large, detail: { about, levels: perk.levels.map((l) => l.description) } };
    };
    const large = new Set(tier.perks.filter((perk) => perk.large).map((perk) => perk.id));
    const parentOf = (perk: Perk) => (perk.large ? undefined : perk.requires.find((id) => large.has(id)));
    const perks = tier.perks.flatMap((perk): Shown[] => {
      if (perk.large) return [{ ...shown(perk), under: tier.perks.filter((p) => parentOf(p) === perk.id).map(shown) }];
      return parentOf(perk) ? [] : [{ ...shown(perk), joins: joins(tree, perk) }];
    });
    // The expansion's tree has one tier that needs no attribute level, so it has nothing to name.
    return tier.requires > 0 ? { name: tier.name ?? `Step ${index + 1}`, needs, locked, perks } : { perks };
  });
}

export function build({ save, character }: CharacterReply): CharacterDescription {
  const trees = character.trees ?? [];
  const traits: Trait[] = trees.map((t) => {
    const levelled = t.tiers.some((tier) => tier.requires > 0);
    return { id: t.attribute, name: label(t), value: levelled ? t.level : undefined, max: levelled ? t.maxLevel : undefined, tree: { text: t.description, steps: steps(t) } };
  });
  const unspent = [
    { id: "attribute-points", name: "Attribute points", value: character.attributePoints },
    { id: "perk-points", name: "Perk points", value: character.perkPoints },
  ].filter((p) => p.value > 0);
  const skills = character.skills.filter((s) => s.name);
  return {
    headline: [
      { id: "level", name: "Level", value: String(level(save)) },
      { id: "street-cred", name: "Street cred", value: String(Math.floor(save.streetCred)) },
      ...unspent.map((p) => ({ ...p, value: String(p.value) })),
    ],
    about: `${spaced(save.lifePath)} · ${spaced(save.difficulty)} · ${played(save.playTime)} played`,
    traits,
    chosen: (trees.find(ownsAny) ?? trees[0])?.attribute,
    note: character.treesUnavailable ? sentence(character.treesUnavailable) : undefined,
    lists: skills.length ? [{ name: "Skills", rows: skills.map((s) => ({ name: s.name!, value: String(s.level), note: `${s.experience} XP` })) }] : [],
  };
}
