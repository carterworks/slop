/** Where things are. North is -z. The tower's crag is the middle of the world. */
export type PlaceId = 'gorge' | 'bog' | 'lanterns' | 'stump' | 'hollow' | 'barrow' | 'ice' | 'font';

export interface Place {
  id: PlaceId;
  name: string;
  x: number;
  z: number;
  /** Radius kept clear of trees. */
  clear: number;
  /** Written in the journal once the place has been seen. */
  note: string;
}

export const PLACES: readonly Place[] = [
  {
    id: 'stump', name: 'The King Stump', x: 96, z: 196, clear: 20,
    note: 'A tree older than the valley, broken off far above my ears. Something shines on top. I need more spring in my step.',
  },
  {
    id: 'lanterns', name: 'The Cold Lanterns', x: 150, z: -262, clear: 21,
    note: 'Three stone lanterns, long unlit, around an empty plinth. They want a flame, and I cannot reach the wicks.',
  },
  {
    id: 'barrow', name: 'The Bramble Barrow', x: -176, z: -258, clear: 17,
    note: 'A little barrow, knotted shut with thorns as thick as my arm. They will not be pushed. Perhaps they can be asked.',
  },
  {
    id: 'bog', name: 'The Drowned Shrine', x: -300, z: 330, clear: 34,
    note: 'A shrine on an island in the black water. I do not swim. Something would have to stand up out of the bog for me.',
  },
  {
    id: 'gorge', name: 'The Lonely Pillar', x: 344, z: 40, clear: 16,
    note: 'A pillar of rock alone in the middle of the gorge, and a bridge that fell a hundred years ago. Roots would hold.',
  },
  {
    id: 'hollow', name: 'The Blind Hollow', x: 40, z: 452, clear: 24,
    note: 'Fog so thick I lost my own paws. There is a thing in there that will not be found until it can be seen.',
  },
  {
    id: 'ice', name: 'The Frozen Bell', x: -70, z: -800, clear: 26,
    note: 'High in the snow, a bell of blue ice with a light asleep inside. It wants warming.',
  },
  {
    id: 'font', name: 'The Dry Font', x: 1190, z: 10, clear: 60,
    note: 'Over the mountain, where nothing grows, a great stone bowl waits with its mouth open. It has not rained here in an age.',
  },
];

export const place = (id: PlaceId) => PLACES.find((p) => p.id === id)!;

export const TOWER = { x: 0, z: 0, radius: 3.5, storey: 2.8 };
export const BOG = { x: -300, z: 330, r: 135, level: 33 };
export const DESERT = { x: 1180, z: 0, r: 330, level: 128 };
export const PILLAR_R = 3.4;

export type Pt = readonly [x: number, z: number, y: number];

/** The river: x, z and the height of its surface, falling all the way to the bog. */
export const RIVER: readonly Pt[] = [
  [205, -735, 168], [180, -668, 118], [150, -610, 76], [96, -520, 55], [40, -430, 50], [-40, -345, 47], [-92, -270, 45],
  [-112, -180, 43], [-128, -80, 41.5], [-162, 20, 40], [-172, 110, 38], [-212, 190, 35.5], [-240, 250, 33], [-262, 300, 32.9],
];

/** Trails: x, z, and the height the ground is graded to. */
export const SNOW_TRAIL: readonly Pt[] = [
  [-30, -470, 58], [-90, -540, 76], [-20, -590, 98], [-105, -640, 122], [-40, -690, 146], [-110, -735, 168], [-70, -775, 184],
];
export const PASS_TRAIL: readonly Pt[] = [
  [390, 40, 52], [470, 10, 64], [540, 50, 86], [610, 0, 112], [690, 30, 140], [770, -10, 158], [850, 20, 150], [930, 0, 134], [1010, 5, 129],
];

/** The gorge runs north to south and tapers out at both ends. */
export const GORGE: readonly Pt[] = [
  [300, -230, 0], [326, -140, 0], [336, -60, 0], [344, 40, 0], [338, 130, 0], [312, 230, 0],
];
