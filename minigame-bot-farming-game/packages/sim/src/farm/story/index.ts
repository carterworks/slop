import type { GameId, SiteId } from "../../api.ts"
import {
  CASH_OUT_FEE,
  GROWTHHACKS_DELAY_TICKS,
  MAX_EMAILS,
  MIN_CASH_OUT,
  SPAM_DELAY_TICKS,
  SUSPICION_LIMIT,
  SUSPICION_WARN_LEVELS,
  TIPS_DELAY_TICKS,
  WARNING_COOLDOWN_TICKS,
} from "../constants.ts"
import { pushEvent } from "../events.ts"
import { recordTransaction } from "../ledger.ts"
import type { Device, FarmContext, FarmState } from "../types.ts"
import * as copy from "./emails.ts"
import type { AccountState, EmailDraft, EmailMessage, StoryState } from "./types.ts"

export type { EmailMessage } from "./types.ts"

export function createAccountState(): AccountState {
  return { email: null, site: false, bank: null, bankLinked: false, extension: false }
}

export function createStoryState(): StoryState {
  return {
    beat: 0,
    emailCreatedTick: null,
    growthhacksAtTick: null,
    installTick: null,
    sent: new Set(),
    suspendedOnce: false,
    lastWarningTick: 0,
    cashOutLanded: false,
  }
}

/** The inbox preview is the first paragraph, trimmed to one row. */
export function emailPreview(body: string): string {
  const first = body.split("\n\n")[0] ?? body
  const flat = first.replaceAll("\n", " ").trim()
  return flat.length <= 90 ? flat : `${flat.slice(0, 89)}…`
}

function unlockBookmark(state: FarmState, site: SiteId): void {
  if (state.bookmarks.includes(site)) return
  state.bookmarks.push(site)
  state.dirty = true
}

function deliver(ctx: FarmContext, draft: EmailDraft): EmailMessage {
  const state = ctx.state
  const email: EmailMessage = {
    id: `email_${state.nextEmailNumber++}`,
    from: draft.from,
    fromAddress: draft.fromAddress,
    subject: draft.subject,
    body: draft.body,
    receivedTick: state.tick,
    read: false,
    spam: draft.spam,
    links: draft.links.map((link) => ({ ...link })),
  }
  state.inbox.push(email)
  if (state.inbox.length > MAX_EMAILS) state.inbox.splice(0, state.inbox.length - MAX_EMAILS)
  pushEvent(state, { type: "email", emailId: email.id, subject: email.subject })
  state.dirty = true
  return email
}

function markSent(state: FarmState, key: string): void {
  state.story.sent.add(key)
  state.dirty = true
}

/** Advances the scripted beat; beats never go backwards. */
export function reachBeat(state: FarmState, beat: number): void {
  if (state.story.beat >= beat) return
  state.story.beat = beat
  state.dirty = true
}

// ---------------------------------------------------------------------------------------
// Command hooks (the command owns validation; the story owns copy and bookkeeping)
// ---------------------------------------------------------------------------------------

export function onEmailCreated(ctx: FarmContext, address: string): void {
  const state = ctx.state
  state.story.emailCreatedTick = state.tick
  reachBeat(state, 1)
  unlockBookmark(state, "zoomail")
  deliver(ctx, copy.zoomailWelcome(address))
}

export function onJoinSite(ctx: FarmContext, address: string): void {
  const state = ctx.state
  reachBeat(state, 3)
  unlockBookmark(state, "playcash")
  deliver(ctx, copy.playcashWelcome(address))
}

export function onOpenBank(ctx: FarmContext, accountNumber: string): void {
  const state = ctx.state
  reachBeat(state, 6)
  unlockBookmark(state, "bank")
  deliver(ctx, copy.bankWelcome(accountNumber))
}

export function onLinkBank(state: FarmState): void {
  reachBeat(state, 7)
}

export function onCashOut(state: FarmState): void {
  reachBeat(state, 8)
}

export function onInstallExtension(ctx: FarmContext): void {
  const state = ctx.state
  reachBeat(state, 10)
  state.story.installTick = state.tick
  unlockBookmark(state, "autotap")
}

// ---------------------------------------------------------------------------------------
// Tick-driven story: delays, cash-outs, warnings and condition milestones
// ---------------------------------------------------------------------------------------

function cashOutReady(ctx: FarmContext): void {
  const state = ctx.state
  if (state.story.sent.has("cashout-ready")) return
  markSent(state, "cashout-ready")
  reachBeat(state, 5)
  unlockBookmark(state, "bank")
  deliver(ctx, copy.cashOutReady())
}

function processCashOuts(ctx: FarmContext): void {
  const state = ctx.state
  const pending = state.pendingCashOuts
  if (pending.length === 0) return
  let write = 0
  for (let index = 0; index < pending.length; index++) {
    const transfer = pending[index] as (typeof pending)[number]
    if (transfer.landsAtTick > state.tick) {
      pending[write++] = transfer
      continue
    }
    state.cash += transfer.net
    recordTransaction(state, "Cash out from PlayCash", transfer.net, "bank")
    const fee = transfer.amount - transfer.net
    const account = state.account.bank?.accountNumber ?? "0000000000"
    deliver(ctx, copy.playcashReceipt(transfer.amount, fee, transfer.net))
    deliver(ctx, copy.bankDepositReceipt(transfer.net, account))
    pushEvent(state, { type: "cashOutLanded", amount: transfer.net })
    if (!state.story.cashOutLanded) {
      state.story.cashOutLanded = true
      state.story.growthhacksAtTick = state.tick + GROWTHHACKS_DELAY_TICKS
    }
    state.dirty = true
  }
  pending.length = write
}

function tipsDue(ctx: FarmContext): void {
  const state = ctx.state
  const story = state.story
  if (story.beat < 10 || story.installTick === null || story.sent.has("tips")) return
  if (state.tick < story.installTick + TIPS_DELAY_TICKS) return
  markSent(state, "tips")
  deliver(ctx, copy.autotapTips())
}

function gameLaunchEmail(ctx: FarmContext, id: GameId, price: number): void {
  const state = ctx.state
  if (state.ownedGames.has(id) || state.siteBalance < price) return
  const key = `game:${id}`
  if (state.story.sent.has(key)) return
  markSent(state, key)
  deliver(ctx, copy.gameLaunch(id, state.siteBalance))
}

function vipInvite(ctx: FarmContext, level: "silver" | "gold", price: number): void {
  const state = ctx.state
  if (state.siteBalance < price) return
  const key = `vip:${level}`
  if (state.story.sent.has(key)) return
  markSent(state, key)
  deliver(ctx, copy.vipInvite(level, state.siteBalance))
}

/**
 * Condition milestones that only move when money does (ad payouts). Keeping them out of
 * the per-tick path keeps the hot loop cheap.
 */
export function storyOnAdPaid(ctx: FarmContext): void {
  const state = ctx.state
  if (!state.account.site) return
  reachBeat(state, 4)
  if (state.siteBalance >= MIN_CASH_OUT) cashOutReady(ctx)

  for (const game of ctx.catalog.games) {
    if (game.price > 0) gameLaunchEmail(ctx, game.id, game.price)
  }
  vipInvite(ctx, "silver", 250)
  vipInvite(ctx, "gold", 4000)

  if (state.account.bank !== null && state.lifetimeEarnings >= 10_000 && !state.story.sent.has("bank:deposits")) {
    markSent(state, "bank:deposits")
    deliver(ctx, copy.bankDepositWarning(state.lifetimeEarnings))
  }
  if (state.lifetimeEarnings >= 1_000_000 && !state.story.sent.has("acquisition")) {
    markSent(state, "acquisition")
    deliver(ctx, copy.acquisitionOffer())
  }
}

/** One warning email per cooldown window, at the highest 60/85 threshold crossed. */
function checkWarnings(ctx: FarmContext): void {
  const state = ctx.state
  const story = state.story
  if (story.lastWarningTick !== 0 && state.tick - story.lastWarningTick < WARNING_COOLDOWN_TICKS) return
  for (const device of state.devices) {
    if (device.id === "personal") continue
    if (device.suspicion >= SUSPICION_LIMIT) continue
    const high = SUSPICION_WARN_LEVELS[1] as number
    const low = SUSPICION_WARN_LEVELS[0] as number
    let level = 0
    if (device.suspicion >= high && !story.sent.has(`warn${high}:${device.id}`)) level = high
    else if (device.suspicion >= low && !story.sent.has(`warn${low}:${device.id}`)) level = low
    if (level === 0) continue
    if (level === high) markSent(state, `warn${low}:${device.id}`)
    markSent(state, `warn${level}:${device.id}`)
    story.lastWarningTick = state.tick
    deliver(ctx, copy.suspicionWarning(device.name, device.id, level, device.suspicion))
    return
  }
}

/** Called by suspicion when a device crosses into suspension (at 100). */
export function storyOnSuspension(ctx: FarmContext, device: Device): void {
  const state = ctx.state
  const key = `suspend:${device.id}`
  if (state.story.sent.has(key)) return
  markSent(state, key)
  deliver(ctx, copy.suspensionNotice(device.name, device.id))
  if (!state.story.suspendedOnce) {
    state.story.suspendedOnce = true
    markSent(state, "freshface")
    deliver(ctx, copy.freshfaceSpam())
  }
  state.dirty = true
}

/** Per-tick story maintenance. Cheap checks first; allocations only when something happens. */
export function storyTick(ctx: FarmContext): void {
  const state = ctx.state
  const story = state.story

  processCashOuts(ctx)

  if (
    !story.sent.has("spam") &&
    story.emailCreatedTick !== null &&
    state.tick >= story.emailCreatedTick + SPAM_DELAY_TICKS
  ) {
    markSent(state, "spam")
    reachBeat(state, 2)
    deliver(ctx, copy.playcashSpam())
  }

  // Catch up after a load or save surgery: money may already satisfy an earlier beat.
  if (state.account.site && state.stats.adsCompleted > 0) reachBeat(state, 4)
  if (state.account.site && state.siteBalance >= MIN_CASH_OUT) cashOutReady(ctx)

  if (story.growthhacksAtTick !== null && !story.sent.has("growthhacks") && state.tick >= story.growthhacksAtTick) {
    markSent(state, "growthhacks")
    reachBeat(state, 9)
    unlockBookmark(state, "autotap-shop")
    deliver(ctx, copy.growthhacks())
  }

  tipsDue(ctx)
  if (state.tick % 60 === 0) checkWarnings(ctx)
}

/** The fee the bank will actually receive, rounded to cents. */
export function cashOutNet(amount: number): number {
  return Math.round(amount * (1 - CASH_OUT_FEE) * 100) / 100
}
