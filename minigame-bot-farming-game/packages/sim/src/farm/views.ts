import type {
  AccountView,
  DeviceView,
  EmailView,
  GameId,
  GameView,
  PendingCashOutView,
  ProgramView,
  ScreenRef,
  TransactionView,
} from "../api.ts"
import { botView } from "./bots.ts"
import { codeLimit, deviceStatus, ipCapacity, rackSlots, sdkFeatures } from "./derive.ts"
import { earningsPerMinute, revenueHistory } from "./revenue.ts"
import { emailPreview } from "./story/index.ts"
import type { EmailMessage } from "./story/types.ts"
import type { Device, FarmContext } from "./types.ts"

function deviceView(ctx: FarmContext, device: Device): DeviceView {
  return {
    id: device.id,
    name: device.name,
    model: device.modelId,
    game: device.game,
    programId: device.programId,
    status: deviceStatus(device),
    score: device.score,
    best: device.best,
    sessions: device.sessions,
    adsCompleted: device.adsCompleted,
    earnings: device.earnings,
    earningsPerMinute: earningsPerMinute(device.recentEarnings, ctx.state.tick),
    suspicion: device.suspicion,
    resetTicksLeft: device.resetTicksLeft,
    bot: botView(device, ctx.state.tick),
  }
}

function emailView(message: EmailMessage): EmailView {
  return {
    id: message.id,
    from: message.from,
    fromAddress: message.fromAddress,
    subject: message.subject,
    preview: emailPreview(message.body),
    body: message.body,
    receivedTick: message.receivedTick,
    read: message.read,
    spam: message.spam,
    links: message.links.map((link) => ({ ...link })),
  }
}

function accountView(ctx: FarmContext): AccountView {
  const account = ctx.state.account
  return {
    email: account.email,
    site: account.site,
    bank: account.bank === null ? null : { accountNumber: account.bank.accountNumber },
    bankLinked: account.bankLinked,
    extension: account.extension,
  }
}

function buildView(ctx: FarmContext): GameView {
  const state = ctx.state
  const devices: DeviceView[] = []
  for (const device of state.devices) devices.push(deviceView(ctx, device))

  const programs: ProgramView[] = []
  for (const program of state.programs.values()) {
    programs.push({
      id: program.id,
      name: program.name,
      source: program.source,
      diagnostics: program.diagnostics.map((diagnostic) => ({
        message: diagnostic.message,
        line: diagnostic.line,
        column: diagnostic.column,
      })),
    })
  }

  const ownedGames: GameId[] = []
  for (const def of ctx.catalog.games) if (state.ownedGames.has(def.id)) ownedGames.push(def.id)
  const ownedUpgrades: string[] = []
  for (const def of ctx.catalog.upgrades) if (state.ownedUpgrades.has(def.id)) ownedUpgrades.push(def.id)

  const inbox: EmailView[] = []
  for (let index = state.inbox.length - 1; index >= 0; index--) inbox.push(emailView(state.inbox[index]!))

  const pendingCashOuts: PendingCashOutView[] = []
  for (const transfer of state.pendingCashOuts) {
    pendingCashOuts.push({ amount: transfer.amount, ticksLeft: Math.max(0, transfer.landsAtTick - state.tick) })
  }

  const transactions: TransactionView[] = []
  for (const entry of state.transactions) {
    transactions.push({ tick: entry.tick, label: entry.label, amount: entry.amount, account: entry.account })
  }

  return {
    tick: state.tick,
    cash: state.cash,
    siteBalance: state.siteBalance,
    lifetimeEarnings: state.lifetimeEarnings,
    earningsPerMinute: earningsPerMinute(state.farmEarnings, state.tick),
    revenueHistory: revenueHistory(state.revenue, state.tick),
    rackSlots: rackSlots(state),
    ipCapacity: ipCapacity(state),
    codeLimit: codeLimit(state),
    sdk: sdkFeatures(state),
    devices,
    programs,
    ownedGames,
    ownedUpgrades,
    milestones: [...state.milestones],
    stats: {
      adsCompleted: state.stats.adsCompleted,
      adsRejected: state.stats.adsRejected,
      sessions: state.stats.sessions,
      bestScores: { ...state.stats.bestScores },
    },
    account: accountView(ctx),
    inbox,
    unread: state.inbox.reduce((count, message) => (message.read ? count : count + 1), 0),
    bookmarks: state.bookmarks.slice(),
    pendingCashOuts,
    transactions,
    story: { beat: state.story.beat },
  }
}

export function view(ctx: FarmContext): GameView {
  const state = ctx.state
  const cached = state.cachedView
  if (cached !== null && !state.dirty && state.viewTick === state.tick) return cached
  const next = buildView(ctx)
  state.cachedView = next
  state.viewTick = state.tick
  state.dirty = false
  return next
}

export function screenFor(ctx: FarmContext, deviceId: string): ScreenRef | null {
  const device = ctx.state.deviceIndex.get(deviceId)
  if (device === undefined || device.game === null) return null
  device.screen.game = device.game
  return device.screen
}
