import { type GameId } from "../games/registry.ts"
import type { Program } from "../games/blocks.ts"
import type { Bux, Cents } from "../lib/money.ts"
import type { UpgradeId } from "../farm/catalog.ts"
import type { MailTemplateId, StoryFlag } from "../story/mails.ts"
import type { BrowserState } from "../browser/state.ts"

export type Millis = number

export type User = {
  readonly username: string
  readonly displayName: string
  readonly password: string
  readonly createdAt: Millis
}

export type MailParams = Readonly<Record<string, string | number>>

export type Mail = {
  readonly id: number
  readonly template: MailTemplateId
  readonly params: MailParams
  readonly receivedAt: Millis
  readonly read: boolean
  readonly folder: "inbox" | "spam" | "trash"
}

export type ScheduledMail = {
  readonly template: MailTemplateId
  readonly params: MailParams
  readonly deliverAt: Millis
}

export type Transaction = {
  readonly id: number
  readonly at: Millis
  readonly description: string
  /** Signed: deposits positive, purchases negative. */
  readonly amount: Cents
  readonly balanceAfter: Cents
}

export type Bank = {
  readonly accountNumber: string
  readonly cardNumber: string
  readonly cardExpiry: string
  readonly cardCvv: string
  readonly balance: Cents
  readonly transactions: readonly Transaction[]
}

export type Captcha =
  | { readonly status: "clear"; readonly botGamesSinceCheck: number }
  | { readonly status: "required"; readonly since: Millis }

export type BuxMembership = {
  readonly joinedAt: Millis
  readonly balance: Bux
  readonly lifetime: Bux
  readonly gamesPlayed: number
  readonly botGamesPlayed: number
  readonly best: Partial<Record<GameId, number>>
  readonly bankLinked: boolean
  readonly cashedOut: Cents
  readonly cashouts: number
  readonly captcha: Captcha
}

export type Slot = {
  readonly game: GameId
  readonly enabled: boolean
}

export type Farm = {
  readonly licenseKey: string
  readonly installed: boolean
  readonly upgrades: Readonly<Record<UpgradeId, number>>
  readonly slots: readonly Slot[]
  /** Only games the player saved rules for; others use the game's starter (farm/programs.ts). */
  readonly programs: Readonly<Partial<Record<GameId, Program>>>
}

export type Story = {
  readonly flags: Partial<Record<StoryFlag, Millis>>
  readonly queue: readonly ScheduledMail[]
}

/**
 * Everything that only exists once you have an Omnivore account. Keeping it
 * in one optional object means "a bank balance without an account" can't be
 * represented.
 */
export type Profile = {
  readonly user: User
  readonly signedIn: boolean
  readonly mail: readonly Mail[]
  readonly bank: Bank
  readonly bux: BuxMembership | null
  readonly farm: Farm | null
  readonly story: Story
  readonly wonAt: Millis | null
  /** Internet-wide switches the player gets after winning. */
  readonly admin: AdminSettings
}

export const ADMIN_SETTINGS = ["noAds", "noBrenda", "comicSans", "noChainLetters"] as const
export type AdminSetting = (typeof ADMIN_SETTINGS)[number]
export type AdminSettings = Readonly<Record<AdminSetting, boolean>>

export const defaultAdmin = (): AdminSettings => ({
  noAds: false,
  noBrenda: false,
  comicSans: false,
  noChainLetters: false,
})

/** Bumped only by `pnpm save:bump`, with a migration. See src/world/save/AGENTS.md. */
export const SAVE_VERSION = 3

export type World = {
  readonly version: typeof SAVE_VERSION
  readonly seq: number
  readonly profile: Profile | null
  readonly browser: BrowserState
}
