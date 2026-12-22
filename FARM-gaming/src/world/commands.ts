import { Result } from "effect"
import { checkProgram, type Program } from "../games/blocks.ts"
import { gameById, isGameId, payoutFor, type GameId } from "../games/registry.ts"
import { ECONOMY, cashoutValue } from "../economy.ts"
import {
  botSpec,
  canBotPlay,
  emptyUpgrades,
  quote,
  UPGRADES,
  type UpgradeId,
} from "../farm/catalog.ts"
import { reduceBrowser, type BrowserCommand } from "../browser/state.ts"
import { addBux, addCents, bux, subBux, type Bux, type Cents } from "../lib/money.ts"
import {
  AlreadyRegistered,
  BadCredentials,
  BankNotLinked,
  BelowMinimum,
  CaptchaRequired,
  FarmNotOwned,
  InsufficientFunds,
  InvalidSignup,
  NoSuchThing,
  NotAMember,
  NotAdmin,
  NotSignedIn,
  UpgradeUnavailable,
  InvalidProgram,
  type DomainError,
} from "./errors.ts"
import {
  defaultAdmin,
  type AdminSetting,
  type Bank,
  type BuxMembership,
  type Farm,
  type Mail,
  type MailParams,
  type Millis,
  type Profile,
  type World,
} from "./types.ts"
import type { MailTemplateId } from "../story/mails.ts"
import { MAIL_TEMPLATES } from "../story/mails.ts"

export type Command =
  | {
      readonly type: "signUp"
      readonly username: string
      readonly displayName: string
      readonly password: string
    }
  | { readonly type: "signIn"; readonly username: string; readonly password: string }
  | { readonly type: "signOut" }
  | { readonly type: "readMail"; readonly id: number }
  | { readonly type: "moveMail"; readonly id: number; readonly folder: Mail["folder"] }
  | { readonly type: "joinBux" }
  | { readonly type: "linkBank" }
  | {
      readonly type: "recordGame"
      readonly game: GameId
      readonly score: number
      readonly by: "human" | "bot"
    }
  | { readonly type: "solveCaptcha" }
  | { readonly type: "cashOut"; readonly amount: Bux }
  | { readonly type: "buyUpgrade"; readonly upgrade: UpgradeId }
  | { readonly type: "installFarm" }
  | {
      readonly type: "setSlot"
      readonly index: number
      readonly game: GameId
      readonly enabled: boolean
    }
  | { readonly type: "saveProgram"; readonly game: GameId; readonly program: Program }
  | { readonly type: "setAdmin"; readonly setting: AdminSetting; readonly on: boolean }
  | { readonly type: "tick" }
  | { readonly type: "browser"; readonly command: BrowserCommand }

/** What a successful command returns. Commands not listed return nothing useful. */
export type CommandResults = {
  readonly recordGame: Bux
  readonly cashOut: Cents
}

export type ResultOf<C extends Command> = C["type"] extends keyof CommandResults
  ? CommandResults[C["type"]]
  : void

/** Facts that happened, for the story director and for UI notifications. */
export type WorldEvent =
  | { readonly type: "signedUp" }
  | { readonly type: "mailArrived"; readonly mail: Mail }
  | { readonly type: "joinedBux" }
  | {
      readonly type: "gamePaid"
      readonly game: GameId
      readonly by: "human" | "bot"
      readonly bux: Bux
    }
  | { readonly type: "captchaRequired" }
  | {
      readonly type: "cashedOut"
      readonly bux: Bux
      readonly amount: Cents
      readonly auto: boolean
    }
  | {
      readonly type: "purchased"
      readonly upgrade: UpgradeId
      readonly level: number
      readonly price: Cents
    }
  | { readonly type: "installed" }
  | { readonly type: "won" }

export type Applied = {
  readonly world: World
  readonly events: readonly WorldEvent[]
  readonly result: unknown
}

type Step<T = undefined> = Result.Result<
  { profile: Profile; events: WorldEvent[]; result?: T },
  DomainError
>

const ok = (profile: Profile, events: WorldEvent[] = [], result?: unknown): Step<unknown> =>
  Result.succeed({ profile, events, result })

/** Scores come from the UI and bot workers; reject ones no real game could produce. */
const isPlausibleScore = (game: GameId, score: number) =>
  isGameId(game) && Number.isInteger(score) && score >= 0 && score <= gameById(game).parScore * 200

const USERNAME = /^[a-z0-9._]{3,20}$/

function randomDigits(n: number, seed: number) {
  let out = ""
  let x = seed
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2 ** 31
    out += String(x % 10)
  }
  return out
}

function newBank(now: Millis): Bank {
  const card = `4${randomDigits(15, now)}`
  const balance = ECONOMY.bankWelcome
  return {
    accountNumber: randomDigits(10, now + 7),
    cardNumber: card,
    cardExpiry: "09/09",
    cardCvv: randomDigits(3, now + 13),
    balance,
    transactions: [
      {
        id: 1,
        at: now,
        description: "WELCOME BONUS - THANK YOU FOR BANKING WITH US",
        amount: balance,
        balanceAfter: balance,
      },
    ],
  }
}

function newMembership(now: Millis): BuxMembership {
  return {
    joinedAt: now,
    balance: ECONOMY.signupBonusBux,
    lifetime: ECONOMY.signupBonusBux,
    gamesPlayed: 0,
    botGamesPlayed: 0,
    best: {},
    bankLinked: false,
    cashedOut: 0 as Cents,
    cashouts: 0,
    captcha: { status: "clear", botGamesSinceCheck: 0 },
  }
}

function newFarm(now: Millis): Farm {
  return {
    licenseKey: `FARM-${randomDigits(4, now)}-${randomDigits(4, now + 1)}-XP`,
    installed: false,
    upgrades: emptyUpgrades(),
    slots: [{ game: "bonk", enabled: false }],
    programs: {},
  }
}

export function deliver(
  profile: Profile,
  template: MailTemplateId,
  params: MailParams,
  now: Millis,
): [Profile, Mail] {
  const id = profile.mail.reduce((m, x) => Math.max(m, x.id), 0) + 1
  const mail: Mail = {
    id,
    template,
    params,
    receivedAt: now,
    read: false,
    folder: MAIL_TEMPLATES[template].folder,
  }
  return [{ ...profile, mail: [mail, ...profile.mail] }, mail]
}

function bankTx(bank: Bank, now: Millis, description: string, amount: Cents): Bank {
  const balance = addCents(bank.balance, amount)
  const id = (bank.transactions[0]?.id ?? 0) + 1
  return {
    ...bank,
    balance,
    transactions: [
      { id, at: now, description, amount, balanceAfter: balance },
      ...bank.transactions,
    ].slice(0, 200),
  }
}

const requireMember = (p: Profile) =>
  p.bux ? Result.succeed(p.bux) : Result.fail(new NotAMember())
const requireFarm = (p: Profile) =>
  p.farm ? Result.succeed(p.farm) : Result.fail(new FarmNotOwned())

function payout(
  profile: Profile,
  game: GameId,
  score: number,
  by: "human" | "bot",
  now: Millis,
): Step<Bux> {
  return Result.flatMap(requireMember(profile), (m) => {
    if (m.captcha.status === "required") return Result.fail(new CaptchaRequired())
    const raw = payoutFor(game, score)
    const earned = by === "bot" ? bux(raw * ECONOMY.botPayoutFactor) : raw
    const best = Math.max(m.best[game] ?? 0, score)
    const sinceCheck =
      by === "bot" ? m.captcha.botGamesSinceCheck + 1 : m.captcha.botGamesSinceCheck
    const crusher = (profile.farm?.upgrades.captcha ?? 0) > 0
    const needsCheck = !crusher && sinceCheck >= ECONOMY.captchaEvery
    let membership: BuxMembership = {
      ...m,
      balance: addBux(m.balance, earned),
      lifetime: addBux(m.lifetime, earned),
      gamesPlayed: m.gamesPlayed + 1,
      botGamesPlayed: m.botGamesPlayed + (by === "bot" ? 1 : 0),
      best: { ...m.best, [game]: best },
      captcha: needsCheck
        ? { status: "required", since: now }
        : { status: "clear", botGamesSinceCheck: crusher ? 0 : sinceCheck },
    }
    const events: WorldEvent[] = [{ type: "gamePaid", game, by, bux: earned }]
    if (needsCheck) events.push({ type: "captchaRequired" })
    let next: Profile = { ...profile, bux: membership }
    const auto = (profile.farm?.upgrades.autocash ?? 0) > 0
    if (auto && membership.bankLinked && membership.balance >= ECONOMY.autoCashAt) {
      const amount = membership.balance
      const value = cashoutValue(amount)
      membership = {
        ...membership,
        balance: subBux(membership.balance, amount),
        cashedOut: addCents(membership.cashedOut, value),
        cashouts: membership.cashouts + 1,
      }
      next = {
        ...next,
        bux: membership,
        bank: bankTx(next.bank, now, "BUXBONANZA PAYOUTS LLC (AUTO)", value),
      }
      events.push({ type: "cashedOut", bux: amount, amount: value, auto: true })
    }
    return Result.succeed({ profile: next, events, result: earned })
  })
}

function applyProfile(profile: Profile | null, cmd: Command, now: Millis): Step<unknown> | null {
  if (cmd.type === "signUp") {
    if (profile) return Result.fail(new AlreadyRegistered())
    const username = cmd.username.trim().toLowerCase()
    const displayName = cmd.displayName.trim()
    if (!displayName)
      return Result.fail(
        new InvalidSignup({ field: "displayName", message: "Please tell us your name." }),
      )
    if (!USERNAME.test(username)) {
      return Result.fail(
        new InvalidSignup({
          field: "username",
          message:
            "Usernames are 3 to 20 characters: lowercase letters, numbers, periods and underscores.",
        }),
      )
    }
    if (cmd.password.length < 6) {
      return Result.fail(
        new InvalidSignup({
          field: "password",
          message: 'Passwords need at least 6 characters. (And no, "password" is not a good one.)',
        }),
      )
    }
    let p: Profile = {
      user: { username, displayName, password: cmd.password, createdAt: now },
      signedIn: true,
      mail: [],
      bank: newBank(now),
      bux: null,
      farm: null,
      story: { flags: { signedUp: now }, queue: [] },
      wonAt: null,
      admin: defaultAdmin(),
    }
    const events: WorldEvent[] = [{ type: "signedUp" }]
    for (const [template, params] of [
      ["welcome_bank", { last4: p.bank.accountNumber.slice(-4) }],
      ["welcome_omnivore", { name: displayName }],
    ] as const) {
      const [next, mail] = deliver(p, template, params, now)
      p = next
      events.push({ type: "mailArrived", mail })
    }
    return ok(p, events)
  }
  if (!profile)
    return cmd.type === "tick" || cmd.type === "browser" ? null : Result.fail(new NotSignedIn())

  switch (cmd.type) {
    case "signIn": {
      const match =
        cmd.username.trim().toLowerCase() === profile.user.username &&
        cmd.password === profile.user.password
      return match ? ok({ ...profile, signedIn: true }) : Result.fail(new BadCredentials())
    }
    case "signOut":
      return ok({ ...profile, signedIn: false })
    case "tick":
    case "browser":
      return null
  }
  if (!profile.signedIn) return Result.fail(new NotSignedIn())

  switch (cmd.type) {
    case "readMail":
    case "moveMail": {
      if (!profile.mail.some((m) => m.id === cmd.id))
        return Result.fail(new NoSuchThing({ what: "message" }))
      const mail = profile.mail.map((m) =>
        m.id !== cmd.id
          ? m
          : cmd.type === "readMail"
            ? { ...m, read: true }
            : { ...m, folder: cmd.folder },
      )
      return ok({ ...profile, mail })
    }
    case "joinBux": {
      if (profile.bux) return ok(profile)
      let p: Profile = { ...profile, bux: newMembership(now) }
      const [next, mail] = deliver(p, "bux_welcome", { name: profile.user.displayName }, now)
      p = next
      return ok(p, [{ type: "joinedBux" }, { type: "mailArrived", mail }])
    }
    case "linkBank":
      return Result.map(requireMember(profile), (m) => ({
        profile: { ...profile, bux: { ...m, bankLinked: true } },
        events: [],
      }))
    case "recordGame":
      if (!isPlausibleScore(cmd.game, cmd.score))
        return Result.fail(new NoSuchThing({ what: "a believable score" }))
      if (cmd.by === "bot" && !(profile.farm && canBotPlay(cmd.game, profile.farm.upgrades))) {
        return Result.fail(new FarmNotOwned())
      }
      return payout(profile, cmd.game, cmd.score, cmd.by, now)
    case "solveCaptcha":
      return Result.map(requireMember(profile), (m) => ({
        profile: {
          ...profile,
          bux: { ...m, captcha: { status: "clear" as const, botGamesSinceCheck: 0 } },
        },
        events: [],
      }))
    case "cashOut":
      return Result.flatMap(requireMember(profile), (m): Step<unknown> => {
        if (!m.bankLinked) return Result.fail(new BankNotLinked())
        const amount = bux(Math.min(Number.isFinite(cmd.amount) ? cmd.amount : 0, m.balance))
        if (amount < ECONOMY.minCashout)
          return Result.fail(new BelowMinimum({ minimum: ECONOMY.minCashout }))
        const value = cashoutValue(amount)
        const membership = {
          ...m,
          balance: subBux(m.balance, amount),
          cashedOut: addCents(m.cashedOut, value),
          cashouts: m.cashouts + 1,
        }
        return Result.succeed({
          profile: {
            ...profile,
            bux: membership,
            bank: bankTx(profile.bank, now, "BUXBONANZA PAYOUTS LLC", value),
          },
          events: [{ type: "cashedOut", bux: amount, amount: value, auto: false }],
          result: value,
        })
      })
    case "buyUpgrade": {
      const owned = profile.farm?.upgrades ?? emptyUpgrades()
      const q = quote(cmd.upgrade, owned)
      if (q.kind !== "available")
        return Result.fail(new UpgradeUnavailable({ upgrade: cmd.upgrade, reason: q.kind }))
      if (profile.bank.balance < q.price) {
        return Result.fail(
          new InsufficientFunds({ needed: q.price, available: profile.bank.balance }),
        )
      }
      const farm = profile.farm ?? newFarm(now)
      const upgrades = { ...farm.upgrades, [cmd.upgrade]: q.level }
      const slots =
        cmd.upgrade === "slots"
          ? [...farm.slots, { game: farm.slots.at(-1)?.game ?? "bonk", enabled: false }]
          : farm.slots
      const bank = bankTx(
        profile.bank,
        now,
        `B0TFARM DIGITAL GOODS (TOKELAU) ${UPGRADES[cmd.upgrade].name.toUpperCase()}`,
        -q.price as Cents,
      )
      const events: WorldEvent[] = [
        { type: "purchased", upgrade: cmd.upgrade, level: q.level, price: q.price },
      ]
      const wonAt = cmd.upgrade === "hunter2" ? now : profile.wonAt
      if (cmd.upgrade === "hunter2") events.push({ type: "won" })
      return ok({ ...profile, bank, farm: { ...farm, upgrades, slots }, wonAt }, events)
    }
    case "installFarm":
      return Result.map(requireFarm(profile), (farm) => ({
        profile: { ...profile, farm: { ...farm, installed: true } },
        events: farm.installed ? [] : [{ type: "installed" as const }],
      }))
    case "setSlot":
      return Result.flatMap(requireFarm(profile), (farm) => {
        if (!farm.slots[cmd.index]) return Result.fail(new NoSuchThing({ what: "bot slot" }))
        if (!isGameId(cmd.game)) return Result.fail(new NoSuchThing({ what: "game" }))
        const slots = farm.slots.map((s, i) =>
          i === cmd.index ? { game: cmd.game, enabled: cmd.enabled } : s,
        )
        return Result.succeed({ profile: { ...profile, farm: { ...farm, slots } }, events: [] })
      })
    case "setAdmin":
      if (profile.wonAt === null) return Result.fail(new NotAdmin())
      return ok({ ...profile, admin: { ...profile.admin, [cmd.setting]: cmd.on } })
    case "saveProgram":
      if (!isGameId(cmd.game)) return Result.fail(new NoSuchThing({ what: "game" }))
      return Result.flatMap(requireFarm(profile), (farm) => {
        const spec = botSpec(farm.upgrades)
        const problems = checkProgram(gameById(cmd.game).bot.blocks, cmd.program, {
          tier: spec.blockTier,
          maxRules: spec.maxRules,
        })
        if (problems.length > 0) return Result.fail(new InvalidProgram({ problems }))
        return Result.succeed({
          profile: {
            ...profile,
            farm: { ...farm, programs: { ...farm.programs, [cmd.game]: cmd.program } },
          },
          events: [],
        })
      })
  }
}

/** Pure transition. Story reactions are layered on by `dispatch` in store.ts. */
export function applyCommand(
  world: World,
  cmd: Command,
  now: Millis,
): Result.Result<Applied, DomainError> {
  if (cmd.type === "browser") {
    return Result.succeed({
      world: { ...world, browser: reduceBrowser(world.browser, cmd.command) },
      events: [],
      result: undefined,
    })
  }
  const step = applyProfile(world.profile, cmd, now)
  if (step === null) return Result.succeed({ world, events: [], result: undefined })
  return Result.map(step, ({ profile, events, result }) => ({
    world: { ...world, profile, seq: world.seq + 1 },
    events,
    result,
  }))
}
