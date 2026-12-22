import { Nothing, type Now } from "@gbsp/frame";
import { CharacterPart } from "@gbsp/frame/character";
import { InventoryPart, type Fact, type Thing } from "@gbsp/frame/inventory";
import { clock, frames } from "./format";
import { Face, spellDetail, useProgress, type Known } from "./progress";
import type { HeldSpell, Item, Live, OfferedPerk, Player, Sale, Wand } from "./types";

// The run's player, or the sentence for why there is none.
function playerOf({ reply, doc }: Now<Live>): Player | string {
  if (doc.savesOnly) return "You keep Noita to what the game writes, as GBSP's config says, so there is no run to follow here. Collections shows what you have discovered.";
  if (!doc.modified) return "There is no run to follow without GBSP's adapter: the line above says how to add it.";
  return reply.player ?? "No run in progress. Start or continue one in Noita and it shows here.";
}

function spell(s: HeldSpell, known: Known | undefined): Thing {
  const k = known?.spells.get(s.id);
  const name = k?.name || s.name || s.id;
  const uses = s.uses >= 0 ? String(s.uses) : undefined;
  const drain = s.mana === undefined ? undefined : String(s.mana);
  const facts: Fact[] = [
    ...(drain ? [{ name: "Mana drain", value: drain }] : []),
    ...(uses ? [{ name: "Uses left", value: uses }] : []),
    ...(s.alwaysCast ? [{ name: "Always cast", value: "Yes" }] : []),
  ];
  return {
    name,
    icon: <Face name={name} icon={k?.icon} frame={k && known!.type(k)?.frame} corner={uses} drain={drain} />,
    detail: k ? spellDetail(k, known!, facts) : { name, facts },
  };
}

function wand(w: Wand, known: Known | undefined, sale?: Pick<Thing, "value" | "dim" | "note">): Thing {
  const always = w.spells.filter((s) => s.alwaysCast);
  const held = w.spells.filter((s) => !s.alwaysCast);
  const count = Math.max(w.capacity, ...held.map((s) => s.slot + 1));
  const drains = w.spells.flatMap((s) => (s.mana === undefined ? [] : [s.mana]));
  return {
    name: w.name || "Wand",
    held: w.active,
    ...sale,
    meters: sale ? [] : [{ name: "Mana", value: Math.round(w.mana), max: Math.round(w.manaMax), kind: "mana" }],
    facts: [
      { name: "Shuffle", value: w.shuffle ? "Yes" : "No" },
      { name: "Spells/Cast", value: String(w.spellsPerCast) },
      { name: "Cast delay", value: frames(w.castDelay) },
      { name: "Recharge", value: frames(w.rechargeTime) },
      { name: "Mana max", value: String(Math.round(w.manaMax)) },
      { name: "Mana charge", value: String(Math.round(w.manaChargeSpeed)) },
      ...(drains.length ? [{ name: "Mana for all spells", value: String(drains.reduce((a, b) => a + b, 0)) }] : []),
      { name: "Capacity", value: String(w.capacity) },
      { name: "Spread", value: `${Math.round(w.spread * 10) / 10}°` },
    ],
    slots: [
      ...(always.length ? [{ name: "Always casts", things: always.map((s) => spell(s, known)) }] : []),
      {
        things: Array.from({ length: count }, (_, i) => {
          const s = held.find((h) => h.slot === i);
          return s ? spell(s, known) : null;
        }),
      },
    ],
  };
}

function flask(it: Item): Thing {
  const { capacity } = it;
  return {
    name: it.name || "Item",
    meters: capacity ? it.materials.map((m) => ({ name: m.name, value: m.amount, max: capacity, text: `${Math.round((m.amount / capacity) * 100)}%`, kind: "material" })) : [],
    facts: capacity ? [] : it.materials.map((m) => ({ name: m.name, value: String(m.amount) })),
    note: capacity && !it.materials.length ? "Empty" : undefined,
  };
}

function sale(s: Sale, gold: number, known: Known | undefined): Thing {
  const price = { value: `$ ${s.price}`, dim: s.price > gold, note: s.price > gold ? "Not enough gold" : undefined };
  if (s.wand) return wand(s.wand, known, price);
  if (!s.spell) return { name: "For sale", ...price };
  const k = known?.spells.get(s.spell.id);
  // The game does not say whether a spell for sale is one the player has never found.
  return { ...spell(s.spell, known), ...price, marks: k && !k.discovered ? ["New"] : undefined };
}

export function InventoryView(now: Now<Live>) {
  const { known } = useProgress();
  const player = playerOf(now);
  if (typeof player === "string") return <Nothing>{player}</Nothing>;
  const forSale = player.nearby?.forSale ?? [];
  return (
    <InventoryPart
      inventory={{
        headline: player.gold === undefined ? undefined : [{ name: "$", value: String(player.gold) }],
        sections: [
          ...(forSale.length ? [{ name: "Here", layout: "cards" as const, things: forSale.map((s) => sale(s, player.gold ?? 0, known)) }] : []),
          ...(player.wands.length ? [{ name: "Wands", layout: "cards" as const, things: player.wands.map((w) => wand(w, known)) }] : []),
          ...(player.items.length ? [{ name: "Items", layout: "cards" as const, things: player.items.map(flask) }] : []),
          ...(player.spells.length ? [{ name: "Spells", layout: "slots" as const, things: player.spells.map((s) => spell(s, known)) }] : []),
        ],
      }}
    />
  );
}

export function Health({ player }: { player: Player }) {
  if (player.health === undefined || !player.maxHealth) return null;
  const share = Math.max(0, Math.min(1, player.health / player.maxHealth));
  return (
    <span className="meter health">
      <span className="bar" style={{ "--fill": `${share * 100}%` } as Record<string, string>} />
      <span>
        + {Math.ceil(player.health)}
        <span className="quiet"> / {Math.ceil(player.maxHealth)}</span>
      </span>
    </span>
  );
}

// A perk's description shows without a tap: the game shows it only on hover.
function perk(p: OfferedPerk, known: Known | undefined, count?: string) {
  const k = known?.perks.get(p.id);
  return { name: k?.name || p.name || p.id, value: count, note: p.description || k?.description, icon: <Face name="" icon={k?.icon} /> };
}

export function CharacterView(now: Now<Live>) {
  const { known } = useProgress();
  const player = playerOf(now);
  if (typeof player === "string") return <Nothing>{player}</Nothing>;
  const run = now.reply.run;
  const offered = player.nearby?.perks ?? [];
  const held = new Map(player.perks.map((k) => [k.id, k.count]));
  const { health, maxHealth } = player;
  return (
    <CharacterPart
      character={{
        headline: [...(run ? [{ name: "Time", value: clock(run.seconds) }, { name: "Kills", value: String(run.enemiesKilled) }] : []), { name: "Orbs", value: String(player.orbs) }],
        about: player.biome || undefined,
        traits: health !== undefined && maxHealth ? [{ id: "health", name: "Health", value: Math.ceil(health), max: Math.ceil(maxHealth), progress: { done: health, total: maxHealth } }] : [],
        lists: [
          ...(offered.length ? [{ name: "Here", rows: offered.map((p) => perk(p, known, held.get(p.id) ? `Held ×${held.get(p.id)}` : undefined)) }] : []),
          ...(player.perks.length ? [{ name: "Perks", rows: player.perks.map((p) => perk(p, known, p.count > 1 ? `×${p.count}` : undefined)) }] : []),
        ],
      }}
    />
  );
}
