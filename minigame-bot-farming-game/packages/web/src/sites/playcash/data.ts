import type { GameId, UpgradeDef } from "@farm/sim"

/** Lobby tabs. "paid" is a pitch, not a filter. */
export type Category = "hot" | "new" | "action" | "skill" | "paid"

export const CATEGORY_TABS: readonly { readonly id: Category; readonly label: string }[] = [
  { id: "hot", label: "Hot" },
  { id: "new", label: "New" },
  { id: "action", label: "Action" },
  { id: "skill", label: "Skill" },
  { id: "paid", label: "Get PAID" },
]

export interface GameMeta {
  readonly kind: "action" | "skill"
  readonly ribbon: "HOT!" | "NEW!" | null
  readonly rating: number
  readonly votes: number
  readonly plays: number
  /** Portal-flavoured copy; the catalog tagline stays the game's own. */
  readonly blurb: string
}

export const GAME_IDS: readonly GameId[] = ["hop", "stack", "lanes", "catch"]

export function isGameId(value: string): value is GameId {
  return (GAME_IDS as readonly string[]).includes(value)
}

export const GAME_NAMES: Readonly<Record<GameId, string>> = {
  hop: "Hoppy Gap",
  stack: "Stackwise",
  lanes: "Lane Panic",
  catch: "Coin Drizzle",
}

export const GAME_META: Readonly<Record<GameId, GameMeta>> = {
  hop: {
    kind: "action",
    ribbon: "HOT!",
    rating: 4.6,
    votes: 18204,
    plays: 1_284_552,
    blurb: "One drone. Infinite gaps. Billboards that want your wallet.",
  },
  stack: {
    kind: "skill",
    ribbon: "NEW!",
    rating: 4.2,
    votes: 6113,
    plays: 486_204,
    blurb: "Drop the block. Cut the overhang. Keep the tower alive.",
  },
  lanes: {
    kind: "action",
    ribbon: null,
    rating: 4.8,
    votes: 3022,
    plays: 921_773,
    blurb: "Three lanes. Too many cars. One very small car.",
  },
  catch: {
    kind: "skill",
    ribbon: "HOT!",
    rating: 4.4,
    votes: 991,
    plays: 208_315,
    blurb: "Catch the coins. Dodge the bombs. Ignore the metaphor.",
  },
}

export interface RankedPlayer {
  readonly name: string
  readonly weekly: number
  readonly you: boolean
}

const RIVALS: readonly { readonly name: string; readonly weekly: number }[] = [
  { name: "xX_darkninja_Xx", weekly: 412.8 },
  { name: "lil_money_07", weekly: 388.2 },
  { name: "FLASHMASTER", weekly: 341.55 },
  { name: "pixel_pirate", weekly: 289.4 },
  { name: "qtpie2002", weekly: 240.75 },
  { name: "GDPR_Enjoyer", weekly: 198.2 },
  { name: "clickwizard", weekly: 151.4 },
]

/** Fake leaderboard with the player inserted by their real lifetime earnings. */
export function rankedPlayers(handle: string, earned: number): readonly RankedPlayer[] {
  const rows: RankedPlayer[] = RIVALS.map(({ name, weekly }) => ({ name, weekly, you: false }))
  rows.push({ name: handle, weekly: Math.max(0, earned), you: true })
  rows.sort((a, b) => b.weekly - a.weekly)
  return rows.slice(0, 8)
}

export function starGlyphs(rating: number): string {
  const filled = Math.max(0, Math.min(5, Math.round(rating)))
  return "★".repeat(filled) + "☆".repeat(5 - filled)
}

export function formatPlays(plays: number): string {
  if (plays >= 1_000_000) return `${(plays / 1_000_000).toFixed(1).replace(/\.0$/, "")}M plays`
  if (plays >= 1_000) return `${Math.round(plays / 1_000)}k plays`
  return `${plays} plays`
}

export function matchesCategory(meta: GameMeta, tab: Category): boolean {
  if (tab === "paid") return false
  // Hot is the front page: everything, best-rated first (the lobby sorts).
  if (tab === "hot") return true
  if (tab === "new") return meta.ribbon === "NEW!" || meta.votes < 10_000
  return meta.kind === tab
}

export function playerHandle(email: string | null): string {
  if (email === null || email.length === 0) return "guest_1337"
  const local = email.split("@")[0] ?? "guest"
  return local.slice(0, 20)
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const

function hashText(text: string): number {
  let hash = 7
  for (let index = 0; index < text.length; index++) {
    hash = (Math.imul(hash, 31) + text.charCodeAt(index)) >>> 0
  }
  return hash
}

/** No join timestamp exists in the view, so the profile gets a stable fake one. */
export function memberSince(email: string | null): string {
  const hash = hashText(email ?? "guest")
  return `${MONTHS[hash % 12]} ${2007 + (hash % 4)}`
}

export function memberNumber(email: string | null): string {
  const hash = hashText(email ?? "guest")
  return `PC-${String(hash % 100_000_000).padStart(8, "0")}`
}

/** The view has no join tick, so the profile shows a stable fake one derived from the address. */
export function memberSinceTick(email: string | null): number {
  return (hashText(email ?? "guest") % 640_000) + 120
}

export interface PayoutBreakdown {
  readonly amount: number
  readonly fee: number
  readonly net: number
}

/** 5% processing fee, rounded to cents so the receipt always adds up. */
export function cashOutBreakdown(amount: number): PayoutBreakdown {
  const clean = Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0
  const fee = Math.round(clean * 5) / 100
  return { amount: clean, fee, net: Math.round((clean - fee) * 100) / 100 }
}

export interface Badge {
  readonly id: string
  readonly name: string
  readonly hint: string
  readonly earned: boolean
}

export interface BadgeInput {
  readonly ads: number
  readonly cash: number
  readonly ownedGames: number
  readonly extension: boolean
  readonly siteBalance: number
}

export function badgesFor(input: BadgeInput): readonly Badge[] {
  return [
    {
      id: "first-blood",
      name: "First Blood",
      hint: "Complete your first paid ad.",
      earned: input.ads >= 1,
    },
    {
      id: "payday",
      name: "Payday",
      hint: "Cash out to Neighborly Bank.",
      earned: input.cash > 0,
    },
    {
      id: "collector",
      name: "Collector",
      hint: "Own two PlayCash games.",
      earned: input.ownedGames >= 2,
    },
    {
      id: "automator",
      name: "Automator",
      hint: "Install the AutoTap extension.",
      earned: input.extension,
    },
    {
      id: "high-roller",
      name: "High Roller",
      hint: "Hold $100 in PlayCash credits.",
      earned: input.siteBalance >= 100,
    },
  ]
}

export interface FakeBank {
  readonly id: string
  readonly name: string
  readonly tagline: string
  readonly supported: boolean
}

/** Only Neighborly Bank exists in this story; the rest are set dressing. */
export const BANKS: readonly FakeBank[] = [
  {
    id: "neighborly",
    name: "Neighborly Bank",
    tagline: "Checking for people who keep their money in a bank.",
    supported: true,
  },
  { id: "moon", name: "MoonBank", tagline: "Your deposit, but on the moon.", supported: false },
  { id: "first-ads", name: "First National Bank of Ads", tagline: "FDIC-adjacent since 2008.", supported: false },
  { id: "grandma", name: "Grandma's Credit Union", tagline: "She knows what you did.", supported: false },
  { id: "offshore", name: "Offshore Trust (Cayman)", tagline: "No questions. Literally none.", supported: false },
]

export interface VipTier {
  readonly id: string
  readonly name: string
  readonly tier: "Silver" | "Gold"
  readonly multiplier: string
  readonly strictness: string
  readonly perks: readonly string[]
}

export const VIP_TIERS: readonly VipTier[] = [
  {
    id: "network.plus",
    name: "PlayCash VIP Silver",
    tier: "Silver",
    multiplier: "1.6×",
    strictness: "1.3×",
    perks: [
      "1.6× the payout on every completed ad",
      "Priority placement in the ad queue",
      "Silver badge next to your name (people will notice)",
      "Stricter fraud checks keep the network happy",
    ],
  },
  {
    id: "network.prime",
    name: "PlayCash VIP Gold",
    tier: "Gold",
    multiplier: "3×",
    strictness: "1.7×",
    perks: [
      "3× the payout on every completed ad",
      "The good advertisers. The ones with budgets.",
      "Gold badge, animated, with a little shine",
      "The algorithm knows your name now",
    ],
  },
]

export function vipTierFor(upgrade: UpgradeDef): VipTier | undefined {
  return VIP_TIERS.find((tier) => tier.id === upgrade.id)
}

export function currentVipTier(owned: readonly string[]): string {
  if (owned.includes("network.prime")) return "Gold"
  if (owned.includes("network.plus")) return "Silver"
  return "OpenBid (free)"
}

/** Cream-and-navy palette of the era, used for deterministic avatar chips. */
const AVATAR_COLORS = ["#1b4fa8", "#0e7a3c", "#b3305f", "#8a4b00", "#5a2ea6", "#0a6c78"] as const

export function avatarColor(name: string): string {
  return AVATAR_COLORS[hashText(name) % AVATAR_COLORS.length]!
}

export function initials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9]/g, "")
  return (clean.slice(0, 2) || "PC").toUpperCase()
}
