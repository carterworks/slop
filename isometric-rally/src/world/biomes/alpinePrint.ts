import { climb, definePrint } from './print';

/**
 * "Gold Dusk Pass": blue-violet snow as cyan tint dots on the shared cream paper
 * (never flat white), a gold dusk sky band, cold slate scree, warm-grey rock with
 * a heavy keyline and a sparse fir treeline below the snowline. The hero is a
 * vermilion-orange car with a paper stripe and solid-K trim, the complement of
 * the blue snow and a livery neither existing stage uses.
 *
 * Snow is the one broad surface in the game built from a single ink: lit is C25,
 * the turned face C50, the away face adds only M25, and the deepest rung (cast
 * shadow) is C100 M25. No rung crosses more than one ink level, so a slope can
 * never jump to a dark patch.
 */
export const ALPINE_PRINT = definePrint(
  '#F1E7C9',
  [
    // Shared road furniture: identical to forest and desert.
    { name: 'road', c: 2, m: 1, y: 1, hex: '#9C9E90' },
    { name: 'rut', c: 2, m: 2, y: 1, hex: '#8F8074' },
    { name: 'shoulder', c: 1, m: 1, y: 1, hex: '#C6AF93' },
    { name: 'chequerDark', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },
    { name: 'chequerLight', c: 0, m: 0, y: 0, hex: '#F1E7C9' },
    {
      name: 'timber',
      c: 1,
      m: 2,
      y: 3,
      hex: '#C28763',
      steps: climb('timber'),
    },
    { name: 'timberLight', c: 1, m: 2, y: 2, hex: '#D9A67A', steps: climb('timberLight') },

    // Gold dusk: R2Y2 band at the top, paper-gold near the horizon.
    { name: 'skyTop', c: 0, m: 1, y: 3, hex: '#EBBF00', steps: climb('skyTop') },
    { name: 'skyLow', c: 0, m: 0, y: 1, hex: '#F1E3A9', steps: climb('skyLow') },
    { name: 'paper', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('paper') },

    // Snow: cyan dots on cream. Broad lit and turned faces live in C25-C50, the
    // away face is a calm C50 M25 grey-blue, and the deepest rung is cast shadow.
    {
      name: 'snowLit',
      c: 1,
      m: 0,
      y: 0,
      hex: '#D8DFC9',
      steps: climb('snowLit', 'snowMid', 'snowShadow', 'snowDeep'),
    },
    {
      name: 'snowMid',
      c: 2,
      m: 0,
      y: 0,
      hex: '#B1C7C3',
      steps: climb('snowMid', 'snowShadow', 'snowShadow', 'snowDeep'),
    },
    {
      name: 'snowShadow',
      c: 2,
      m: 1,
      y: 0,
      hex: '#B7C0C4',
      steps: climb('snowShadow', 'snowShadow', 'snowShadow', 'snowDeep'),
    },
    // Wind-carved slabs are lit ground too: a pale lavender tint, one ink lighter
    // than the away-face recipe, so a slab field never reads as a shadow.
    {
      name: 'snowSlab',
      c: 1,
      m: 1,
      y: 0,
      hex: '#CFC3CE',
      steps: climb('snowSlab', 'snowShadow', 'snowShadow', 'snowDeep'),
    },
    { name: 'snowDeep', c: 3, m: 1, y: 0, hex: '#4E8FA8', steps: climb('snowDeep') },
    // Glint patches hold warm gold through the turn — the anti-flat-field sparkle,
    // and the one place the dusk's gold reaches the ground now the horizon never does.
    // The C step is split over one rung so no ladder step doubles an ink.
    {
      name: 'snowGlint',
      c: 0,
      m: 0,
      y: 2,
      hex: '#F1E164',
      steps: climb('snowGlint', 'snowGlintMid', 'snowMid', 'snowShadow'),
    },
    {
      name: 'snowGlintMid',
      c: 1,
      m: 0,
      y: 1,
      hex: '#D5DCAE',
      steps: climb('snowGlintMid', 'snowMid', 'snowShadow', 'snowDeep'),
    },
    // Frozen patches: solid C, one magenta level only once it is in shadow.
    { name: 'ice', c: 3, m: 0, y: 0, hex: '#009DBD', steps: climb('ice', 'ice', 'ice', 'snowDeep') },

    // Scree verge: cold slate, no yellow, so it never reads as forest's ochre.
    // Lit is a pale cool grey, the turned face is a calm two-ink blue-grey.
    {
      name: 'dirtLit',
      c: 1,
      m: 1,
      y: 0,
      hex: '#D5CEC2',
      steps: climb('dirtLit', 'dirtMid', 'dirtShadow', 'dirtDeep'),
    },
    {
      name: 'dirtMid',
      c: 2,
      m: 1,
      y: 0,
      hex: '#B7C0C4',
      steps: climb('dirtMid', 'dirtShadow', 'dirtShadow', 'dirtDeep'),
    },
    {
      name: 'dirtShadow',
      c: 2,
      m: 2,
      y: 0,
      hex: '#ABA3B2',
      steps: climb('dirtShadow', 'dirtShadow', 'dirtShadow', 'dirtDeep'),
    },
    { name: 'dirtDeep', c: 3, m: 2, y: 0, hex: '#4E7BA0', steps: climb('dirtDeep') },

    // Rock: sandstone — a buff sun face, a tan turn and a warm away face. The old
    // cyan-plus-yellow mix averaged to olive, which on snow reads as scrub, not
    // stone; this ladder keeps the sun and turn to two warm inks (M and Y) so a
    // boulder prints as calm tan, not a red three-ink speckle. Only the away and
    // cast-shadow rungs carry a full C plate.
    {
      name: 'rockLit',
      c: 0,
      m: 1,
      y: 1,
      hex: '#EFD9A8',
      steps: climb('rockLit', 'rockMid', 'rockShadow', 'rockCast'),
    },
    {
      name: 'rockMid',
      c: 0,
      m: 1,
      y: 2,
      hex: '#E3BE8C',
      steps: climb('rockMid', 'rockShadow', 'rockShadow', 'rockCast'),
    },
    {
      name: 'rockShadow',
      c: 1,
      m: 1,
      y: 2,
      hex: '#C7AC80',
      steps: climb('rockShadow', 'rockShadow', 'rockShadow', 'rockCast'),
    },
    { name: 'rockCast', c: 2, m: 2, y: 2, hex: '#A98B72', steps: climb('rockCast') },
    // The rock ladder's old cast rung, kept only as the crowd's trouser tone (the
    // `rockDeep` role slot): finishing the rock ladder must not repaint spectators.
    { name: 'rockDeep', c: 3, m: 2, y: 2, hex: '#468C78', steps: climb('rockDeep') },

    // The sparse fir treeline keeps forest's ladder: solid green, teal turn, a
    // blue-violet shadow side. Magenta stays at 25-50%, so no tree prints black.
    {
      name: 'foliageLit',
      c: 3,
      m: 0,
      y: 3,
      hex: '#009500',
      steps: climb('foliageLit', 'foliageMid', 'foliageShadow', 'foliageDeep'),
    },
    {
      name: 'foliageMid',
      c: 3,
      m: 0,
      y: 2,
      hex: '#00977A',
      steps: climb('foliageMid', 'foliageShadow', 'foliageShadow', 'foliageDeep'),
    },
    {
      name: 'foliageShadow',
      c: 3,
      m: 1,
      y: 2,
      hex: '#007F70',
      steps: climb('foliageShadow', 'foliageShadow', 'foliageShadow', 'foliageDeep'),
    },
    { name: 'foliageDeep', c: 3, m: 2, y: 2, hex: '#1F5A6B', steps: climb('foliageDeep') },
    {
      name: 'foliageTip',
      c: 2,
      m: 0,
      y: 3,
      hex: '#A0B500',
      steps: climb('foliageTip', 'foliageLit', 'foliageMid', 'foliageShadow'),
    },

    {
      name: 'trunkLit',
      c: 1,
      m: 2,
      y: 2,
      hex: '#C28763',
      steps: climb('trunkLit', 'trunkMid', 'trunkShadow', 'trunkDeep'),
    },
    {
      name: 'trunkMid',
      c: 2,
      m: 2,
      y: 2,
      hex: '#A06E4C',
      steps: climb('trunkMid', 'trunkShadow', 'trunkShadow', 'trunkDeep'),
    },
    {
      name: 'trunkShadow',
      c: 2,
      m: 3,
      y: 2,
      hex: '#8A5A36',
      steps: climb('trunkShadow', 'trunkShadow', 'trunkShadow', 'trunkDeep'),
    },
    { name: 'trunkDeep', c: 3, m: 3, y: 2, hex: '#5E3A24', steps: climb('trunkDeep') },

    // Hero: vermilion-orange (M50 Y100) with a paper stripe and K trim. Orange is
    // the complement of the blue snow, and neither forest's red nor desert's
    // purple-blue, so the hero reads as a different car on every stage.
    {
      name: 'carBody',
      c: 0,
      m: 2,
      y: 3,
      hex: '#E86500',
      steps: climb('carBody', 'carBodyMid', 'carBodyShadow', 'carBodyDeep'),
    },
    { name: 'carBodyMid', c: 1, m: 2, y: 3, hex: '#C25500', steps: climb('carBodyMid') },
    { name: 'carBodyShadow', c: 2, m: 3, y: 3, hex: '#A02400', steps: climb('carBodyShadow') },
    { name: 'carBodyDeep', c: 2, m: 3, y: 2, hex: '#8A1E00', steps: climb('carBodyDeep') },
    { name: 'carStripe', c: 0, m: 0, y: 0, hex: '#F7F3E8', steps: climb('carStripe') },
    { name: 'carAccent', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },
    { name: 'carGlass', c: 3, m: 2, y: 1, hex: '#004060', steps: climb('carGlass') },
    { name: 'carTyre', c: 0, m: 0, y: 0, k: true, hex: '#14161A' },
    { name: 'carShadow', c: 2, m: 3, y: 2, hex: '#8A1E00', steps: climb('carShadow') },
    // The PB phantom: flat C50 like the other stages, with paper knocking out
    // the glass and trim, so it stays a tint and never a K rival.
    { name: 'ghost', c: 2, m: 0, y: 0, hex: '#B1C7C3', steps: climb('ghost', 'ghost', 'ghost', 'ghostDeep') },
    { name: 'ghostDeep', c: 3, m: 0, y: 0, hex: '#009DBD', steps: climb('ghostDeep') },

    // Snow spray, not dust: the puff fades by stepping down a recipe.
    { name: 'dust', c: 2, m: 0, y: 0, hex: '#B1C7C3', steps: climb('dust') },
    { name: 'dustFade', c: 1, m: 0, y: 0, hex: '#D8DFC9', steps: climb('dustFade') },
    { name: 'skid', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },

    // Crowd and signage: solid primaries, no dots, so they pop off the snow.
    { name: 'crowdRed', c: 0, m: 3, y: 0, hex: '#DF006D', steps: climb('crowdRed') },
    { name: 'crowdYellow', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('crowdYellow') },
    { name: 'crowdBlue', c: 3, m: 0, y: 0, hex: '#00AEEF', steps: climb('crowdBlue') },
    { name: 'crowdPaper', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('crowdPaper') },
    { name: 'signBoard', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('signBoard') },
    { name: 'signStripe', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },
    { name: 'signChevron', c: 0, m: 3, y: 0, hex: '#DF006D', steps: climb('signChevron') },
    { name: 'signYellow', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('signYellow') },
  ],
  {
    terrainLit: 'snowLit',
    terrainMid: 'snowMid',
    terrainShadow: 'snowShadow',
    terrainDeep: 'snowDeep',
    snowLit: 'snowLit',
    snowMid: 'snowMid',
    snowShadow: 'snowShadow',
    snowSlab: 'snowSlab',
    snowDeep: 'snowDeep',
    snowGlint: 'snowGlint',
    ice: 'ice',
    // No grass or sand at this altitude: a ground accent is snow, moss is lichen.
    grassLit: 'snowLit',
    grassMid: 'snowMid',
    grassShadow: 'snowShadow',
    grassDeep: 'snowDeep',
    mossLit: 'foliageMid',
    mossMid: 'foliageShadow',
    mossShadow: 'foliageShadow',
    mossDeep: 'foliageDeep',
    dirtLit: 'dirtLit',
    dirtMid: 'dirtMid',
    dirtShadow: 'dirtShadow',
    dirtDeep: 'dirtDeep',
    sandLit: 'snowLit',
    sandMid: 'snowMid',
    sandShadow: 'snowShadow',
    sandDeep: 'snowDeep',
    sandDrift: 'snowGlint',
    rockLit: 'rockLit',
    rockMid: 'rockMid',
    rockShadow: 'rockShadow',
    rockDeep: 'rockDeep',
    sandstoneLit: 'rockLit',
    sandstoneMid: 'rockMid',
    cactusLit: 'foliageLit',
    cactusMid: 'foliageMid',
    cactusShadow: 'foliageShadow',
    cactusDeep: 'foliageDeep',
    scrubLit: 'foliageMid',
    scrubMid: 'foliageMid',
    scrubShadow: 'foliageShadow',
    scrubDeep: 'foliageDeep',
    foliageLit: 'foliageLit',
    foliageMid: 'foliageMid',
    foliageShadow: 'foliageShadow',
    foliageDeep: 'foliageDeep',
    foliageTip: 'foliageTip',
    trunkLit: 'trunkLit',
    trunkMid: 'trunkMid',
    trunkShadow: 'trunkShadow',
    trunkDeep: 'trunkDeep',
    road: 'road',
    rut: 'rut',
    shoulder: 'shoulder',
    chequerDark: 'chequerDark',
    chequerLight: 'chequerLight',
    timber: 'timber',
    timberLight: 'timberLight',
    skyTop: 'skyTop',
    skyLow: 'skyLow',
    paper: 'paper',
    carBody: 'carBody',
    carStripe: 'carStripe',
    carAccent: 'carAccent',
    carGlass: 'carGlass',
    carTyre: 'carTyre',
    carShadow: 'carShadow',
    ghost: 'ghost',
    dust: 'dust',
    dustFade: 'dustFade',
    skid: 'skid',
    crowdRed: 'crowdRed',
    crowdYellow: 'crowdYellow',
    crowdBlue: 'crowdBlue',
    crowdPaper: 'crowdPaper',
    signBoard: 'signBoard',
    signStripe: 'signStripe',
    signChevron: 'signChevron',
    signYellow: 'signYellow',
    flower: 'signYellow',
  },
);
