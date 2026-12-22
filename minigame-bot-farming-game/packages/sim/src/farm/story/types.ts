import type { EmailLink, SiteId } from "../../api.ts"

/** A delivered email: copy plus runtime metadata. */
export interface EmailMessage {
  id: string
  from: string
  fromAddress: string
  subject: string
  body: string
  receivedTick: number
  read: boolean
  spam: boolean
  links: EmailLink[]
}

/** Copy for an email before it is delivered (the inbox supplies the id and tick). */
export interface EmailDraft {
  readonly from: string
  readonly fromAddress: string
  readonly subject: string
  readonly body: string
  readonly spam: boolean
  readonly links: readonly EmailLink[]
}

export interface AccountState {
  email: string | null
  site: boolean
  bank: { accountNumber: string } | null
  bankLinked: boolean
  extension: boolean
}

/** A PlayCash -> bank transfer waiting out its processing time. */
export interface PendingCashOut {
  /** What the player asked to cash out (before the fee). */
  amount: number
  /** What will land in the bank (after the fee). */
  net: number
  landsAtTick: number
}

export interface Transaction {
  tick: number
  label: string
  amount: number
  account: "site" | "bank"
}

/**
 * Story progression plus the flags that keep condition-driven milestone emails from
 * repeating. `beat` only tracks the scripted storyboard (0-10); milestone emails are
 * tracked by `sent` keys and never move `beat`.
 */
export interface StoryState {
  beat: number
  /** Tick the ZooMail account was created, for the spam delay. */
  emailCreatedTick: number | null
  /** Tick the growthhacks99 email is due (first cash-out landing + 20 s). */
  growthhacksAtTick: number | null
  /** Tick the extension was installed, for the AutoTap tips delay. */
  installTick: number | null
  /** One-shot email keys already sent ("game:stack", "warn60:dev_1", ...). */
  sent: Set<string>
  /** First suspension unlocks the one-time FreshFace IDs spam. */
  suspendedOnce: boolean
  lastWarningTick: number
  /** First cash-out landing schedules the growthhacks email once. */
  cashOutLanded: boolean
}

export type { EmailLink, SiteId }
