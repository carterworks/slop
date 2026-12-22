/** Copy and ASCII furniture for the AutoTap storefront. Kept out of the component so the shop reads as a page, not a wall of strings. */

export const AUTOTAP_ART = String.raw`
    _         _        _____
   / \  _   _| |_ ___ |_   _|_ _ _ __
  / _ \| | | | __/ _ \  | |/ _' | '_ \
 / ___ \ |_| | || (_) | | | (_| | |_) |
/_/   \_\__,_|\__\___/  |_|\__,_| .__/
                                |_|
`

export const RULE = "=".repeat(74)
export const THIN = "-".repeat(74)

export const TAGLINE = [
  "the extension that taps so u dont have to.",
  "installs in 1 click. reads ur screen. pretends to be u. totally normal.",
]

export const PGP_BLOCK = String.raw`-----BEGIN PGP PUBLIC KEY BLOCK-----
Version: GnuPG v2.4.7 (definitely)

mQINBF+7d3sBEADQ9r2fZk1Tq0xV8pLm3nYcW6hJ4sB1uE7aD9gK2oR5tN8vX0
iP3qM6yC1fH4jL7sW9zA2bE5gK8nQ1rT4vX6yZ0cD3fG6jM9pS2uW5aB8eH1
kL4nR7tV0yA3cF6iJ9mP2sX5zB8dG1hK4oQ7uW0aE3fI6lN9rT2vY5bC8eH
=3f9Q
-----END PGP PUBLIC KEY BLOCK-----`

export interface Review {
  readonly user: string
  readonly stars: string
  readonly when: string
  readonly body: string
  readonly helpful: string
}

export const REVIEWS: readonly Review[] = [
  {
    user: "xX_t4pd4nce_Xx",
    stars: "★★★★★",
    when: "3 days ago",
    body: "it works. my tabs are free. i am free. i have not touched a mouse in 6 days.",
    helpful: "412 people found this helpful",
  },
  {
    user: "notafed",
    stars: "★☆☆☆☆",
    when: "1 week ago",
    body: "made my laptop hot. also i now have 14 bank accounts. 5 stars.",
    helpful: "289 people found this helpful",
  },
  {
    user: "braden_99",
    stars: "★★★★☆",
    when: "2 weeks ago",
    body: "told them braden sent me. they did not care. the tabs work though. one of them is a server now i think.",
    helpful: "97 people found this helpful",
  },
  {
    user: "growth_is_a_mindset",
    stars: "★★★★★",
    when: "3 weeks ago",
    body: "installed at 2am. woke up at 9am with $4.11 and a new personality. no refunds needed.",
    helpful: "1,204 people found this helpful",
  },
]

export const SECTION_ORDER = ["hardware", "functions", "plans", "scripts", "proxies", "identities"] as const
export type ShopSection = (typeof SECTION_ORDER)[number]

export const SECTION_LABEL: Record<ShopSection, string> = {
  hardware: "hardware",
  functions: "functions",
  plans: "plans",
  scripts: "scripts",
  proxies: "proxies",
  identities: "identities",
}

export const SECTION_BLURB: Record<ShopSection, string> = {
  hardware: "instances that live in the background. they do not get tired. they do not unionize.",
  functions: "ur bots are blind. fix that. bought once, applies to every instance u own.",
  plans: "more concurrent instances. more everything. the math is not complicated.",
  scripts: "write more code. we charge by the character. obviously.",
  proxies: "one IP is a fingerprint. sixty IPs is a crowd. blend in.",
  identities: "new name. new face. new you. no questions (we ask no questions).",
}

/** Vendor notes are per listing, because the vendor typed them at 3am. */
export const VENDOR_NOTES: Record<string, string> = {
  burner: "a tab that never asks to be the active tab. 10 looks a second. barely alive.",
  refurb: "no window. no toolbar. no one to notice it's gone.",
  devboard: "someone else's computer. we asked nicely (we paid).",
  rackpro: "60 looks a second. the fans are a threat and a promise.",
  "cam.clip": "blurry vision is still vision. 4-unit grid, plus or minus 1.5 chaos.",
  "cam.hd": "0.5-unit precision. we read the page so u don't have to.",
  ocr: "turns pixels into words. turns words into money.",
  imu: "exact velocities. physics is not a crime (yet).",
  humanizer: "adds 0-3 ticks of hesitation. looks bored. looks human.",
  overclock: "x1.5 polls, x1.5 heat. laptops are disposable.",
  "rack.2": "3 tabs at once. a small crowd.",
  "rack.3": "8 at once. now it's a scene.",
  "rack.4": "20 at once. tell no one.",
  "rack.5": "48 at once. at this point u are the internet.",
  "code.2": "600 to 2000 chars. room to breathe (and loop).",
  "code.3": "2000 to 6000. write a novel. it plays games.",
  "code.4": "6000 to 30000. the novel writes itself.",
  "sdk.timing": "wait(n) and rng(). time is a number now.",
  "sdk.storage": "store.get/set. remember things across deaths.",
  "sdk.fleet": "fleet.post/inbox. the tabs talk to each other.",
  "proxy.1": "3 to 8 IPs. stop sharing a face.",
  "proxy.2": "8 to 20 IPs. a small neighbourhood.",
  "proxy.3": "20 to 60 IPs. the neighbours stopped asking.",
}

export const VENDOR = {
  handle: "d3fin1tely_l3git",
  stars: "★★★★☆",
  sales: "2,113 sales",
  joined: "joined 2019",
  positive: "99.1% positive (of the reviews we kept)",
  response: "responds in 3 days",
} as const

export const TRUST_BADGES = ["ESCROW ✓", "PGP ✓", "NO REFUNDS", "NO LOGS*"] as const

export const PERMISSIONS: readonly string[] = [
  "Read and change all your data on all websites",
  "Pretend to be you",
  "Access your bank account (for convenience)",
  "Know when you are asleep (recommended)",
]
