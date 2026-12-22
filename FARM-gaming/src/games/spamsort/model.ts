import { shuffle, type Seed } from "../../lib/rng.ts"
import { choice, verb, type GameModel } from "../contract.ts"

export type Contact = { readonly name: string; readonly address: string }

export const CONTACTS: readonly Contact[] = [
  { name: "Mom", address: "lindasue1957@omnivore.com" },
  { name: "Brenda at BuxBonanza", address: "brenda.k@buxbonanza.biz" },
  { name: "Omnivore Bank", address: "alerts@bank.omnivore.com" },
  { name: "n0b0dy", address: "n0b0dy@b0tfarm.tk" },
  { name: "Kevin", address: "kev.the.dude@omnivore.com" },
  { name: "Coach Dale", address: "dale@millbrooksoccer.org" },
]

type Template = {
  readonly name: string
  readonly from: string
  readonly subject: string
  readonly spam: boolean
}

const contact = (name: string, subject: string): Template => {
  const c = CONTACTS.find((x) => x.name === name)
  return { name, from: c?.address ?? "", subject, spam: false }
}
const real = (name: string, from: string, subject: string): Template => ({
  name,
  from,
  subject,
  spam: false,
})
const spam = (name: string, from: string, subject: string): Template => ({
  name,
  from,
  subject,
  spam: true,
})

// Real mail from contacts is allowed to look spammy, and some spam is quiet:
// the subject alone never decides it. Every spam has at least one tell a bot
// can check (shouting, $$$, digits for letters, a shady domain, or a contact's
// name on the wrong address).
export const TEMPLATES: readonly [Template, ...Template[]] = [
  contact("Mom", "FREE kittens!!! your aunt's cat had six"),
  contact("Mom", "CALL ME"),
  contact("Mom", "fwd: fwd: FW: funny pics!!!"),
  contact("Mom", "did you get my last email?"),
  contact("Mom", "WIN a ham at the church raffle saturday"),
  contact("Brenda at BuxBonanza", "YOUR BUX ARE READY $$$"),
  contact("Brenda at BuxBonanza", "Congrats, you're a BuxBonanza WINNER!!"),
  contact("Brenda at BuxBonanza", "new games this week"),
  contact("Omnivore Bank", "URGENT: new login on your account"),
  contact("Omnivore Bank", "Deposit received: $12.40"),
  contact("Omnivore Bank", "Your statement is ready"),
  contact("n0b0dy", "ur b0ts r ready"),
  contact("n0b0dy", "FREE upgrade (4 u only)"),
  contact("Kevin", "DUDE check this out"),
  contact("Kevin", "u still owe me $20"),
  contact("Coach Dale", "practice moved to 5pm"),
  contact("Coach Dale", "SNACK SCHEDULE!!!"),
  real("Pixel Parts", "orders@pixelparts.com", "Your order has shipped"),
  real("Millbrook Library", "desk@millbrooklibrary.org", "Your book is due friday"),
  real("Dave P.", "dave.p@omnivore.com", "re: the couch you're selling"),
  real("Westfield High", "reunion@westfieldhigh.org", "Class of '96 reunion RSVP"),
  real("Smile Central", "frontdesk@smilecentral.com", "Reminder: cleaning on tuesday"),
  real("Sarah M.", "sarah.m@omnivore.com", "notes from today's meeting"),
  spam("Luxury Deals", "deals@luxury-replicas.biz", "FREE R0LEX WATCHES!!!"),
  spam("Cash Now", "cashnow@wealth-secret.info", "$$$ MAKE MONEY FAST $$$"),
  spam("Prize Dept", "prize@lotto-claims.ws", "U HAVE WON 1,000,000 BUX"),
  spam("Lonely Hearts", "hello@lonely-hearts.cc", "hot singles in ur area"),
  spam("Dr. Miracle", "health@miracle-pill.info", "Lose 30 lbs in 3 days!!!"),
  spam("Approvals", "approvals@quick-l0an.biz", "re: ur l0an is APPR0VED"),
  spam("Claims Center", "claims@prize-center.tk", "CONGRATULATIONS WINNER"),
  spam("OEM Warez", "sales@oem-warez.cc", "Cheap s0ftware 90% OFF"),
  spam("Duke Reginald", "duke.reginald@royal-gravlax.gov.zz", "a confidential business offer"),
  spam("Omnivore Bank", "security@omnivore-bank.info", "please verify your account"),
  spam("Parcel Notice", "notice@parcel-tracking.ws", "your package could not be delivered"),
  spam("Accounts", "billing@acct-dept.biz", "invoice attached"),
  spam("Mom", "lindasue1957@omnivore.ws", "hi sweetie click this link"),
  spam("Brenda at BuxBonanza", "brenda.k@bux-bonanza.biz", "your bux account is suspended"),
  spam("Kevin", "kev.the.dude@0mnivore.com", "is this u in this video??"),
  spam("Coach Dale", "dale@millbrook-soccer.info", "team fundraiser, send gift cards"),
]

export type Mail = {
  readonly id: number
  readonly name: string
  readonly from: string
  readonly subject: string
  readonly spam: boolean
  readonly bornAt: number
  readonly fallsAt: number
}

export type Bin = "inbox" | "spam"

export type SortResult = {
  readonly mail: Mail
  readonly to: Bin
  readonly correct: boolean
  readonly points: number
  readonly at: number
}

export type SpamState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly streak: number
  readonly nextId: number
  readonly nextSpawnAt: number
  readonly deck: readonly number[]
  /** Front first: the mail at the sorting gate is belt[0]. */
  readonly belt: readonly Mail[]
  readonly lastSort: SortResult | null
  readonly lastMiss: { readonly mail: Mail; readonly at: number } | null
  readonly sorted: number
  readonly wrong: number
  readonly missed: number
}

export type SpamAction = { readonly sort: Bin }

const DURATION = 40_000
const WRONG = -15
const MISSED = -10
export const STREAK_CAP = 10

const progress = (t: number) => Math.min(1, t / DURATION)
const spawnGap = (t: number) => 1450 - 600 * progress(t)
const travel = (t: number) => 5200 - 2000 * progress(t)

export const isContact = (m: { readonly from: string }) =>
  CONTACTS.some((c) => c.address === m.from)

function draw(state: SpamState): readonly [Template, SpamState] {
  let { deck, seed } = state
  if (deck.length === 0) {
    const [order, s] = shuffle(
      seed,
      TEMPLATES.map((_, i) => i),
    )
    deck = order
    seed = s
  }
  const [head = 0, ...rest] = deck
  return [TEMPLATES[head] ?? TEMPLATES[0], { ...state, deck: rest, seed }]
}

function spawn(state: SpamState): SpamState {
  const [tpl, s] = draw(state)
  const at = s.nextSpawnAt
  const mail: Mail = { ...tpl, id: s.nextId, bornAt: at, fallsAt: at + travel(at) }
  return {
    ...s,
    belt: [...s.belt, mail],
    nextId: s.nextId + 1,
    nextSpawnAt: at + spawnGap(at),
  }
}

export const position = (m: Mail, t: number) =>
  Math.min(1, Math.max(0, (t - m.bornAt) / (m.fallsAt - m.bornAt)))

export const spamsort: GameModel<SpamState, SpamAction> = {
  durationMs: DURATION,
  init: (seed) => ({
    seed,
    t: 0,
    score: 0,
    streak: 0,
    nextId: 1,
    nextSpawnAt: 300,
    deck: [],
    belt: [],
    lastSort: null,
    lastMiss: null,
    sorted: 0,
    wrong: 0,
    missed: 0,
  }),
  tick(state, dt) {
    const t = state.t + dt
    let s: SpamState = { ...state, t }
    while (s.nextSpawnAt <= t) s = spawn(s)
    const fallen = s.belt.filter((m) => m.fallsAt <= t)
    const last = fallen.at(-1)
    if (!last) return s
    return {
      ...s,
      belt: s.belt.filter((m) => m.fallsAt > t),
      score: Math.max(0, s.score + MISSED * fallen.length),
      streak: 0,
      missed: s.missed + fallen.length,
      lastMiss: { mail: last, at: Math.min(t, last.fallsAt) },
    }
  },
  act(state, { sort: to }) {
    const [mail, ...rest] = state.belt
    if (!mail) return state
    const correct = mail.spam === (to === "spam")
    const streak = correct ? state.streak + 1 : 0
    const points = correct ? 10 + Math.min(streak, STREAK_CAP) : WRONG
    return {
      ...state,
      belt: rest,
      score: Math.max(0, state.score + points),
      streak,
      sorted: state.sorted + (correct ? 1 : 0),
      wrong: state.wrong + (correct ? 0 : 1),
      lastSort: { mail, to, correct, points, at: state.t },
    }
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: () => false,
  view: (s) => ({
    streak: s.streak,
    contacts: CONTACTS.map((c) => ({ name: c.name, address: c.address })),
    mails: s.belt.map((m) => ({
      id: m.id,
      name: m.name,
      from: m.from,
      subject: m.subject,
      y: Math.round(position(m, s.t) * 100) / 100,
      msLeft: Math.max(0, Math.round(m.fallsAt - s.t)),
    })),
  }),
  actions: {
    sort: verb(choice("folder", ["inbox", "spam"]), "Sort view.mails[0], the email at the front."),
  },
}
