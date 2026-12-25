export const MATERIALS = ['moss', 'ember', 'dew', 'feather', 'slate'] as const;
export type Material = (typeof MATERIALS)[number];

export const MATERIAL: Record<Material, { name: string; where: string }> = {
  moss: { name: 'Old Moss', where: 'deep under the thickest trees' },
  ember: { name: 'Embercap', where: 'glowing at the foot of old trunks' },
  dew: { name: 'Streamglass', where: 'washed up along the river and the bog' },
  feather: { name: 'Owl Feather', where: 'in clearings, and up where the wind is' },
  slate: { name: 'Singing Slate', where: 'on steep stony ground, and along the gorge' },
};

export type SpellId =
  | 'lantern' | 'roots' | 'cap' | 'part' | 'fog' | 'kindle' | 'hearth' | 'rain' | 'stones' | 'lightfoot';

export interface Spell {
  id: SpellId;
  name: string;
  of: readonly [Material, Material];
  does: string;
}

/** Any two different things make a spell. */
export const SPELLS: readonly Spell[] = [
  { id: 'lantern', name: 'Will-o’-Lantern', of: ['moss', 'ember'], does: 'A small light keeps you company. It leans toward moonlight.' },
  { id: 'roots', name: 'Rootbridge', of: ['moss', 'dew'], does: 'Roots grow the way you are looking, across a gap or up a height.' },
  { id: 'cap', name: 'Springcap', of: ['moss', 'feather'], does: 'A very bouncy toadstool. Each bounce goes higher.' },
  { id: 'part', name: 'Kindly Part', of: ['moss', 'slate'], does: 'Asks thorns to let you by. Flowers tend to answer too.' },
  { id: 'fog', name: 'Lift the Veil', of: ['ember', 'dew'], does: 'Opens a wide room in the fog, for a while.' },
  { id: 'kindle', name: 'Flying Spark', of: ['ember', 'feather'], does: 'Throws a spark that lights a wick or wakes something frozen.' },
  { id: 'hearth', name: 'Hearthstone', of: ['ember', 'slate'], does: 'A campfire that is kind to everything near it. You can rest there.' },
  { id: 'rain', name: 'Call the Rain', of: ['dew', 'feather'], does: 'It rains. Things that were dry drink, and the forest offers more.' },
  { id: 'stones', name: 'Standing Stones', of: ['dew', 'slate'], does: 'Stones stand up out of the water ahead. On dry land, one lifts you.' },
  { id: 'lightfoot', name: 'Lightfoot', of: ['feather', 'slate'], does: 'You weigh about as much as a thought.' },
];

export const spell = (id: SpellId) => SPELLS.find((s) => s.id === id)!;

export const brewOf = (a: Material, b: Material): Spell | undefined =>
  SPELLS.find((s) => (s.of[0] === a && s.of[1] === b) || (s.of[0] === b && s.of[1] === a));

export const CASTS_PER_BREW = 3;
