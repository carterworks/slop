/**
 * Deterministic fake-banner copy. Kept free of DOM so it can be unit tested in node;
 * `index.tsx` renders one of these as pure CSS. Cosmetic only.
 */

export type BannerSize = "leaderboard" | "rectangle" | "skyscraper" | "mobile"
export type BannerTheme = "portal" | "darkweb"

export interface BannerDimensions {
  readonly width: number
  readonly height: number
}

/** The real-world IAB sizes the slot imitates. */
export const BANNER_SIZES: Readonly<Record<BannerSize, BannerDimensions>> = {
  leaderboard: { width: 728, height: 90 },
  rectangle: { width: 300, height: 250 },
  skyscraper: { width: 160, height: 600 },
  mobile: { width: 320, height: 50 },
}

export type BannerBadge = "burst" | "warning" | "coin" | "cross" | "heart" | "arrow"

export interface BannerCreative {
  readonly brand: string
  readonly headline: string
  readonly sub: string
  readonly cta: string
  readonly badge: BannerBadge
  /** CSS palette slot, 0-5 (portal) or 0-2 (darkweb). */
  readonly palette: number
  readonly blink: boolean
  readonly marquee: boolean
}

interface BannerTemplate {
  readonly brand: string
  readonly headline: string
  readonly sub: string
  readonly cta: string
  readonly badge: BannerBadge
}

const PORTAL: readonly BannerTemplate[] = [
  {
    brand: "HotLocalSingles",
    headline: "HOT SINGLES IN YOUR AREA",
    sub: "They are 3.2 km away and they also play minigames.",
    cta: "MEET THEM NOW >",
    badge: "heart",
  },
  {
    brand: "RAMware 2009",
    headline: "DOWNLOAD MORE RAM NOW",
    sub: "Your computer has empty memory slots. Fill them today.",
    cta: "DOWNLOAD RAM",
    badge: "arrow",
  },
  {
    brand: "SystemDefender",
    headline: "WARNING: (3) VIRUSES DETECTED",
    sub: "Your PC is at risk. Run the free scan that finds everything.",
    cta: "REMOVE VIRUSES",
    badge: "warning",
  },
  {
    brand: "BellyAway",
    headline: "LOSE BELLY FAT WITH 1 WEIRD TRICK",
    sub: "Doctors hate him. He is now a doctor too.",
    cta: "SEE THE TRICK",
    badge: "burst",
  },
  {
    brand: "HideVPN",
    headline: "VPN 99% OFF (TODAY ONLY)",
    sub: "Hide your IP from the internet, and also from us.",
    cta: "GET 99% OFF",
    badge: "cross",
  },
  {
    brand: "DogeMoon",
    headline: "DOGEMOON 1000X GUARANTEED",
    sub: "Backed by a dog. Literally a dog. Buy before Monday.",
    cta: "BUY DOGEMOON",
    badge: "coin",
  },
  {
    brand: "VisitorRewards",
    headline: "You are the 1,000,000th visitor!",
    sub: "Claim your free iPod Nano. Offer expires immediately.",
    cta: "CLAIM PRIZE",
    badge: "burst",
  },
  {
    brand: "YachtRefi",
    headline: "REFINANCE YOUR YACHT",
    sub: "Rates as low as yes. No paperwork, no questions, no yacht.",
    cta: "REFI NOW",
    badge: "coin",
  },
  {
    brand: "DentistGate",
    headline: "LOCAL MAN DISCOVERS DENTISTS HATE HIM",
    sub: "One weird trick to never floss again. Dentists are furious.",
    cta: "WATCH VIDEO",
    badge: "warning",
  },
  {
    brand: "CashToolbar",
    headline: "INSTALL OUR TOOLBAR (IT'S FREE)",
    sub: "We will install three other toolbars for you as a gift.",
    cta: "INSTALL FREE",
    badge: "arrow",
  },
  {
    brand: "WinnerCash",
    headline: "CONGRATULATIONS! YOU WON $500",
    sub: "You were selected by our random selection algorithm.",
    cta: "GET $500",
    badge: "burst",
  },
  {
    brand: "SlimCoffee",
    headline: "DRINK COFFEE. LOSE WEIGHT. GET PAID.",
    sub: "Miracles now available in a can, with a subscription.",
    cta: "TRY IT FREE",
    badge: "heart",
  },
]

const DARKWEB: readonly BannerTemplate[] = [
  {
    brand: "RAM4U",
    headline: "dowload MORE RAM now",
    sub: "ur pc has empty slotz. fill them b4 they r gone.",
    cta: "dowload ram >>",
    badge: "arrow",
  },
  {
    brand: "cleanPC",
    headline: "WARNING: 3 virus detected",
    sub: "ur pc is infected (probly). run our tool. no logs. trust.",
    cta: "clean it now",
    badge: "warning",
  },
  {
    brand: "T0TAL VPN",
    headline: "VPN 99% OF (1 day only)",
    sub: "hide ur ip from every1 except us. we keep a copy.",
    cta: "get vpn >>",
    badge: "cross",
  },
  {
    brand: "D0GEM00N",
    headline: "d0gemoon 1000x (serious)",
    sub: "backed by a doge. audited by a guy called chad.",
    cta: "buy d0ge",
    badge: "coin",
  },
  {
    brand: "burner.ids",
    headline: "fresh identiteis, cheap",
    sub: "new name, new face, new reviews. no questionz asked.",
    cta: "browse ids >>",
    badge: "burst",
  },
  {
    brand: "yacht.refi",
    headline: "refinance ur yacht (no yacht needed)",
    sub: "we dont check. u dont tell. every1 is happy.",
    cta: "refi now",
    badge: "coin",
  },
  {
    brand: "dentist.leaks",
    headline: "dentists hate this 1 trick",
    sub: "local man stops flossing. what happened next is illegal.",
    cta: "watch vid",
    badge: "warning",
  },
  {
    brand: "m00n.pay",
    headline: "u r the 1,000,000th visitor",
    sub: "claim prize b4 it expires. it expires in 4 secondz.",
    cta: "claim $$$",
    badge: "burst",
  },
]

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

const cache = new Map<string, BannerCreative>()

/** Same seed and theme always render the same banner. */
export function bannerCopy(seed: number, theme: BannerTheme): BannerCreative {
  const key = `${theme}:${seed}`
  const cached = cache.get(key)
  if (cached) return cached
  const rng = mulberry32((seed >>> 0) ^ (theme === "darkweb" ? 0x9e3779b9 : 0x51ed270b))
  const template = pick(rng, theme === "darkweb" ? DARKWEB : PORTAL)
  const paletteCount = theme === "darkweb" ? 3 : 6
  const creative: BannerCreative = {
    brand: template.brand,
    headline: template.headline,
    sub: template.sub,
    cta: template.cta,
    badge: template.badge,
    palette: Math.floor(rng() * paletteCount),
    // Enough variety that a grid of slots does not move in lockstep.
    blink: rng() < 0.35,
    marquee: rng() < 0.4,
  }
  if (cache.size > 500) cache.clear()
  cache.set(key, creative)
  return creative
}

/** Class list shared by the component and the size tests. */
export function bannerClassName(size: BannerSize, theme: BannerTheme, palette: number): string {
  const safePalette = Math.max(0, palette)
  return `banner-ad banner-${size} banner-${theme} banner-palette-${safePalette}`
}
