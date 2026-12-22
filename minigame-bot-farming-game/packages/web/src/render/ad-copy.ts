/**
 * Deterministic procedural ad creative. No DOM here so the copy generator can be
 * unit-tested in node; the canvas renderer lives in ad.ts.
 */

export type ProductKind = "box" | "bottle" | "phone" | "pill" | "orb" | "can"

export interface AdCategory {
  readonly id: string
  readonly product: ProductKind
  readonly taglines: readonly string[]
  readonly claims: readonly string[]
  readonly cta: readonly string[]
}

export const AD_CATEGORIES: readonly AdCategory[] = [
  {
    id: "mattress",
    product: "box",
    taglines: ["Mattress for your mattress.", "Sleep is a subscription now.", "Rest, delivered monthly."],
    claims: ["Certified dream-grade foam", "0% awake", "Now 40% more horizontal"],
    cta: ["Sleep now", "Start resting", "Install a mattress"],
  },
  {
    id: "crypto",
    product: "orb",
    taglines: ["Crypto, but for dogs.", "Your money, but funnier.", "The blockchain's emotional layer."],
    claims: ["Backed by vibes", "Audited by a guy named Chad", "Even more volatile"],
    cta: ["Buy the dip", "Get coins", "Install wallet"],
  },
  {
    id: "skincare",
    product: "bottle",
    taglines: ["Serum that serums your serum.", "Ten steps. One face.", "Your pores called. They're scared."],
    claims: ["Clinically adjacent", "Now with more acid", "Dermatologist-adjacent"],
    cta: ["Glow now", "Buy serum", "Install face"],
  },
  {
    id: "productivity",
    product: "phone",
    taglines: ["Never be offline again.", "Your calendar is a personality.", "Do more. Sleep is optional."],
    claims: ["Synced to everything", "37 new notifications", "AI-powered busywork"],
    cta: ["Get organized", "Sync everything", "Install app"],
  },
  {
    id: "dogfood",
    product: "can",
    taglines: ["Dinner, but for your dog.", "Wet food, dry wit.", "He'll never know it's premium."],
    claims: ["Real-ish chicken", "Vet-adjacent approved", "Now in gravy"],
    cta: ["Feed the dog", "Buy dinner", "Install snack"],
  },
  {
    id: "fitness",
    product: "pill",
    taglines: ["Exercise, minus the moving.", "Sweat in a can.", "Six-pack abs, shipped flat."],
    claims: ["Burns calories by association", "No gym required", "As seen on a screen"],
    cta: ["Get fit", "Start sweating", "Install abs"],
  },
  {
    id: "dating",
    product: "phone",
    taglines: [
      "Meet people near your ads.",
      "Love, algorithmically optimized.",
      "Your soulmate is 2 km away. Or a bot.",
    ],
    claims: ["12 matches nearby", "Verified-ish profiles", "Now with fewer exes"],
    cta: ["Start matching", "Find love", "Install date"],
  },
  {
    id: "vpn",
    product: "orb",
    taglines: ["Privacy, but premium.", "We hide you from everyone but us.", "Your data, our problem."],
    claims: ["256-bit-ish", "No logs (trust us)", "Servers in 4 countries"],
    cta: ["Get private", "Hide now", "Install VPN"],
  },
  {
    id: "streaming",
    product: "box",
    taglines: ["Everything, eventually.", "Cancel anytime. Then resubscribe.", "The content you already own, again."],
    claims: ["Now with ads", "4K on some devices", "New season coming soon"],
    cta: ["Start watching", "Stream now", "Install app"],
  },
  {
    id: "coffee",
    product: "can",
    taglines: ["Coffee².", "Legally, it's a personality.", "Sleep is for the un-caffeinated."],
    claims: ["9 shots per can", "Ethically sourced-ish", "Now with more jitters"],
    cta: ["Drink now", "Buy caffeine", "Install coffee"],
  },
  {
    id: "insurance",
    product: "box",
    taglines: ["Insurance for your insurance.", "Protect your protection.", "Because life happens to everyone."],
    claims: ["Covers almost nothing", "Claims processed in 6–8 weeks", "Low monthly fee"],
    cta: ["Get covered", "Buy peace", "Install policy"],
  },
  {
    id: "water",
    product: "bottle",
    taglines: ["Cold-pressed water.", "Hydration, rebranded.", "It's water, but expensive."],
    claims: ["Alkaline-ish", "From a mountain, probably", "Naturally wet"],
    cta: ["Drink water", "Buy hydration", "Install water"],
  },
  {
    id: "gadget",
    product: "phone",
    taglines: ["A phone for your phone.", "Smarter than your router.", "The future, slightly delayed."],
    claims: ["Now with AI", "Battery sold separately", "Firmware 2.1 coming soon"],
    cta: ["Upgrade now", "Buy gadget", "Install device"],
  },
]

const PREFIXES = [
  "Lum",
  "Zeph",
  "Nap",
  "Doz",
  "Quil",
  "Nim",
  "Aur",
  "Mox",
  "Kip",
  "Fabl",
  "Snooz",
  "Brix",
  "Calm",
  "Vex",
  "Glow",
  "Thriv",
  "Cush",
  "Hush",
  "Loop",
  "Nudge",
  "Zest",
  "Sprig",
  "Nimb",
  "Orb",
  "Quirk",
  "Bliss",
]

const SUFFIXES = [
  "ora",
  "ix",
  "ly",
  "nest",
  "ify",
  "hub",
  "tide",
  "loop",
  "byte",
  "wise",
  "pop",
  "mint",
  "go",
  "mo",
  "va",
  "io",
  "ux",
  "ab",
]

export const AD_PALETTES: readonly (readonly [string, string, string])[] = [
  ["#7c5cff", "#22d3ee", "#0b1020"],
  ["#ff5c8a", "#ffcf5c", "#25101c"],
  ["#22c55e", "#a3e635", "#0a1f14"],
  ["#f97316", "#facc15", "#251305"],
  ["#0ea5e9", "#e879f9", "#081625"],
  ["#f43f5e", "#14b8a6", "#1b0b10"],
]

export interface AdCopy {
  readonly brand: string
  readonly category: string
  readonly tagline: string
  readonly claim: string
  readonly cta: string
  readonly product: ProductKind
  readonly palette: readonly [string, string, string]
  readonly layout: number
  /** 4.2 – 4.9, always "almost perfect". */
  readonly rating: string
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(rng: () => number, list: readonly T[]): T => list[Math.floor(rng() * list.length)] as T

const cache = new Map<number, AdCopy>()

/** Deterministic: the same seed always yields the same brand, copy and palette. */
export function adCopy(seed: number): AdCopy {
  const cached = cache.get(seed)
  if (cached) return cached

  const rng = mulberry32(seed)
  const category = pick(rng, AD_CATEGORIES)
  const brand = `${pick(rng, PREFIXES)}${pick(rng, SUFFIXES)}`
  const copy: AdCopy = {
    brand,
    category: category.id,
    tagline: pick(rng, category.taglines),
    claim: pick(rng, category.claims),
    cta: pick(rng, category.cta),
    product: category.product,
    palette: pick(rng, AD_PALETTES),
    layout: Math.floor(rng() * 3),
    rating: (4.2 + Math.floor(rng() * 8) / 10).toFixed(1),
  }
  if (cache.size > 600) cache.clear()
  cache.set(seed, copy)
  return copy
}
