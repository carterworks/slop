import type { Command, CommandResult, Currency, GameId, UpgradeDef } from "../api.ts"
import { attachBot, requestBotRestart, stopBot } from "./bots.ts"
import {
  CASH_OUT_LANDING_TICKS,
  MAX_DEVICE_NAME,
  MAX_PROGRAM_NAME,
  MIN_CASH_OUT,
  RESET_TICKS,
  SELL_REFUND,
  STARTING_DEVICE_GAME,
  STARTING_PROGRAM_NAME,
  SUSPICION_LIMIT,
} from "./constants.ts"
import { codeLimit, modelFor, purchaseCount, rackSlots, reassignPurchaseIndexes, resetCost } from "./derive.ts"
import { createDevice, defaultDeviceName, setDeviceGame } from "./devices.ts"
import { pushEvent } from "./events.ts"
import { recordTransaction } from "./ledger.ts"
import { checkMilestones } from "./milestones.ts"
import { scheduleProgramCheck } from "./programs.ts"
import {
  cashOutNet,
  onCashOut,
  onEmailCreated,
  onInstallExtension,
  onJoinSite,
  onLinkBank,
  onOpenBank,
} from "./story/index.ts"
import type { Device, FarmContext, Program } from "./types.ts"

const fail = (error: string): CommandResult => ({ ok: false, error })

const ok = (id?: string): CommandResult => (id === undefined ? { ok: true } : { ok: true, id })

function deviceOf(ctx: FarmContext, id: unknown): Device | undefined {
  return typeof id === "string" ? ctx.state.deviceIndex.get(id) : undefined
}

const MONEY = (value: number): string => `$${value.toFixed(2)}`

const shortfall = (currency: Currency, name: string, price: number): string =>
  currency === "bank"
    ? `Not enough money in the bank: ${name} costs ${MONEY(price)}.`
    : `Not enough PlayCash: ${name} costs ${MONEY(price)}.`

const USERNAME = /^[a-z0-9._]{3,20}$/
/** Cash amounts are dollars and cents; floating-point noise must not leave dust behind. */
const roundMoney = (value: number): number => Math.round(value * 100) / 100

export function applyCommand(ctx: FarmContext, command: Command): CommandResult {
  if (typeof command !== "object" || command === null) return fail("A command must be an object with a type.")
  const type = (command as { readonly type?: unknown }).type
  if (typeof type !== "string") return fail("A command needs a type.")
  switch (type) {
    case "createEmail":
      return createEmail(ctx, (command as { readonly username?: unknown }).username)
    case "readEmail":
      return readEmail(ctx, (command as { readonly emailId?: unknown }).emailId)
    case "joinSite":
      return joinSite(ctx)
    case "openBank":
      return openBank(ctx)
    case "linkBank":
      return linkBank(ctx)
    case "cashOut":
      return cashOut(ctx, (command as { readonly amount?: unknown }).amount)
    case "installExtension":
      return installExtension(ctx)
    case "buyDevice":
      return buyDevice(ctx, (command as { readonly model?: unknown }).model)
    case "sellDevice":
      return sellDevice(ctx, (command as { readonly deviceId?: unknown }).deviceId)
    case "renameDevice":
      return renameDevice(ctx, command as { deviceId: string; name: string })
    case "setDeviceGame":
      return setGame(ctx, command as { deviceId: string; game: GameId | null })
    case "buyGame":
      return buyGame(ctx, (command as { readonly game?: unknown }).game)
    case "buyUpgrade":
      return buyUpgrade(ctx, (command as { readonly upgrade?: unknown }).upgrade)
    case "saveProgram":
      return saveProgram(ctx, command as { programId?: string; name: string; source: string })
    case "deleteProgram":
      return deleteProgram(ctx, (command as { readonly programId?: unknown }).programId)
    case "assignProgram":
      return assignProgram(ctx, command as { deviceId: string; programId: string | null })
    case "setPower":
      return setPower(ctx, command as { deviceId: string; on: boolean })
    case "resetDevice":
      return resetDevice(ctx, (command as { readonly deviceId?: unknown }).deviceId)
    case "input":
      return input(ctx, command as { deviceId: string; button: string; down: boolean })
    default:
      return fail(`Unknown command "${String(type)}".`)
  }
}

// ---------------------------------------------------------------------------------------
// ZooMail / PlayCash / Neighborly Bank
// ---------------------------------------------------------------------------------------

function createEmail(ctx: FarmContext, username: unknown): CommandResult {
  const state = ctx.state
  if (typeof username !== "string" || !USERNAME.test(username)) {
    return fail("A ZooMail username is 3-20 characters of a-z, 0-9, dot or underscore.")
  }
  if (state.account.email !== null) return fail("You already have a ZooMail account.")
  const address = `${username}@zoomail.net`
  state.account.email = address
  onEmailCreated(ctx, address)
  state.dirty = true
  return ok()
}

function readEmail(ctx: FarmContext, emailId: unknown): CommandResult {
  const state = ctx.state
  if (typeof emailId !== "string") return fail("No such email.")
  let found = false
  for (const message of state.inbox) {
    if (message.id !== emailId) continue
    message.read = true
    found = true
    break
  }
  if (!found) return fail("No such email.")
  state.dirty = true
  return ok()
}

function joinSite(ctx: FarmContext): CommandResult {
  const state = ctx.state
  if (state.account.email === null) return fail("Create a ZooMail account first.")
  if (state.account.site) return fail("You already have a PlayCash account.")
  state.account.site = true
  onJoinSite(ctx, state.account.email)
  const personal = state.deviceIndex.get("personal")
  if (personal !== undefined) setDeviceGame(ctx, personal, STARTING_DEVICE_GAME)
  state.dirty = true
  return ok()
}

function fakeAccountNumber(ctx: FarmContext): string {
  const rng = ctx.state.rng
  let number = String(1 + rng.int(9))
  for (let index = 1; index < 10; index++) number += String(rng.int(10))
  return number
}

function openBank(ctx: FarmContext): CommandResult {
  const state = ctx.state
  if (state.account.email === null) return fail("Create a ZooMail account first.")
  if (state.account.bank !== null) return fail("You already have a Neighborly Bank account.")
  const accountNumber = fakeAccountNumber(ctx)
  state.account.bank = { accountNumber }
  onOpenBank(ctx, accountNumber)
  state.dirty = true
  return ok()
}

function linkBank(ctx: FarmContext): CommandResult {
  const state = ctx.state
  if (!state.account.site) return fail("Join PlayCash first.")
  if (state.account.bank === null) return fail("Open a Neighborly Bank account first.")
  if (state.account.bankLinked) return fail("Those accounts are already linked.")
  state.account.bankLinked = true
  onLinkBank(state)
  state.dirty = true
  return ok()
}

function cashOut(ctx: FarmContext, rawAmount: unknown): CommandResult {
  const state = ctx.state
  if (!state.account.bankLinked) return fail("Link a bank account before cashing out.")
  if (typeof rawAmount !== "number" || !Number.isFinite(rawAmount)) return fail("A cash-out needs an amount.")
  const amount = roundMoney(rawAmount)
  if (amount < MIN_CASH_OUT) return fail(`The smallest cash out is ${MONEY(MIN_CASH_OUT)}.`)
  if (amount > state.siteBalance + 1e-6) {
    return fail(`Not enough PlayCash: you have ${MONEY(state.siteBalance)}.`)
  }
  const net = cashOutNet(amount)
  state.siteBalance = Math.max(0, roundMoney(state.siteBalance - amount))
  state.pendingCashOuts.push({ amount, net, landsAtTick: state.tick + CASH_OUT_LANDING_TICKS })
  recordTransaction(state, "Cash out to Neighborly Bank", -amount, "site")
  onCashOut(state)
  state.dirty = true
  return ok()
}

function installExtension(ctx: FarmContext): CommandResult {
  const state = ctx.state
  if (state.account.extension) return fail("The AutoTap extension is already installed.")
  if (state.story.beat < 9) return fail("You have not found the extension yet. Check your inbox.")
  const hop = ctx.index.games.get(STARTING_DEVICE_GAME)
  if (hop === undefined) return fail("The starter program is unavailable.")
  state.account.extension = true
  onInstallExtension(ctx)
  const id = `prog_${state.nextProgramNumber++}`
  const program: Program = {
    id,
    name: STARTING_PROGRAM_NAME,
    source: hop.starterProgram,
    storage: {},
    diagnostics: [],
    revision: 0,
    checking: true,
  }
  state.programs.set(id, program)
  program.revision++
  scheduleProgramCheck(ctx, program)
  state.dirty = true
  return ok(id)
}

// ---------------------------------------------------------------------------------------
// Economy
// ---------------------------------------------------------------------------------------

function buyDevice(ctx: FarmContext, modelId: unknown): CommandResult {
  const state = ctx.state
  if (!state.account.extension) return fail("Install the AutoTap extension first.")
  const model = typeof modelId === "string" ? ctx.index.models.get(modelId) : undefined
  if (model === undefined || !model.purchasable) return fail(`Unknown device "${String(modelId)}".`)
  const slots = rackSlots(state)
  if (purchaseCount(state) >= slots) {
    return fail(`Your AutoTap plan is full (${slots} instances). Buy a bigger plan first.`)
  }
  if (state.cash < model.price) return fail(shortfall("bank", model.name, model.price))
  state.cash -= model.price
  recordTransaction(state, `AutoTap · ${model.name}`, -model.price, "bank")
  const number = state.nextDeviceNumber++
  const device = createDevice(state, {
    id: `dev_${number}`,
    modelId: model.id,
    name: defaultDeviceName(ctx, model.id, purchaseCount(state) + 1),
    purchaseIndex: purchaseCount(state),
    game: null,
  })
  state.devices.push(device)
  state.deviceIndex.set(device.id, device)
  pushEvent(state, { type: "purchase", item: model.name, cost: model.price })
  checkMilestones(ctx, state)
  state.dirty = true
  return ok(device.id)
}

function sellDevice(ctx: FarmContext, deviceId: unknown): CommandResult {
  const state = ctx.state
  const device = deviceOf(ctx, deviceId)
  if (device === undefined) return fail("No such device.")
  if (device.id === "personal") return fail("You cannot sell your own tab.")
  const model = modelFor(ctx, device)
  if (model === undefined) return fail("No such device.")
  stopBot(ctx, device)
  const refund = model.price * SELL_REFUND
  state.cash += refund
  recordTransaction(state, `Sold ${model.name}`, refund, "bank")
  state.devices = state.devices.filter((candidate) => candidate !== device)
  state.deviceIndex.delete(device.id)
  reassignPurchaseIndexes(state)
  state.dirty = true
  return ok()
}

function renameDevice(ctx: FarmContext, command: { deviceId: string; name: string }): CommandResult {
  const device = deviceOf(ctx, command.deviceId)
  if (device === undefined) return fail("No such device.")
  if (typeof command.name !== "string") return fail("A device name must be text.")
  const name = command.name.trim().slice(0, MAX_DEVICE_NAME)
  if (name.length === 0) return fail("A device name cannot be empty.")
  device.name = name
  ctx.state.dirty = true
  return ok()
}

function setGame(ctx: FarmContext, command: { deviceId: string; game: GameId | null }): CommandResult {
  const device = deviceOf(ctx, command.deviceId)
  if (device === undefined) return fail("No such device.")
  const game = command.game
  if (game !== null) {
    if (typeof game !== "string" || !ctx.index.games.has(game as GameId)) return fail("Unknown game.")
    if (!ctx.state.ownedGames.has(game)) return fail("You do not own that game.")
  }
  setDeviceGame(ctx, device, game)
  return ok()
}

function buyGame(ctx: FarmContext, game: unknown): CommandResult {
  const state = ctx.state
  if (!state.account.site) return fail("Join PlayCash first.")
  if (typeof game !== "string" || !ctx.index.games.has(game as GameId)) return fail(`Unknown game "${String(game)}".`)
  const id = game as GameId
  if (state.ownedGames.has(id)) return fail("You already own that game.")
  const def = ctx.index.games.get(id)
  if (def === undefined) return fail(`Unknown game "${id}".`)
  if (state.siteBalance < def.price) return fail(shortfall("site", def.name, def.price))
  state.siteBalance -= def.price
  state.ownedGames.add(id)
  recordTransaction(state, `PlayCash · ${def.name}`, -def.price, "site")
  pushEvent(state, { type: "purchase", item: def.name, cost: def.price })
  checkMilestones(ctx, state)
  state.dirty = true
  return ok()
}

function buyUpgrade(ctx: FarmContext, upgradeId: unknown): CommandResult {
  const state = ctx.state
  const upgrade = typeof upgradeId === "string" ? ctx.index.upgrades.get(upgradeId) : undefined
  if (upgrade === undefined) return fail(`Unknown upgrade "${String(upgradeId)}".`)
  if (upgrade.category === "vip" && !state.account.site) return fail("Join PlayCash first.")
  if (state.ownedUpgrades.has(upgrade.id)) return fail("You already own that upgrade.")
  const missing = upgrade.requires.find((required) => !state.ownedUpgrades.has(required))
  if (missing !== undefined) {
    const required = ctx.index.upgrades.get(missing)
    return fail(`Requires ${required?.name ?? missing} first.`)
  }
  if (upgrade.currency === "site") {
    if (state.siteBalance < upgrade.price) return fail(shortfall("site", upgrade.name, upgrade.price))
    state.siteBalance -= upgrade.price
    recordTransaction(state, `PlayCash · ${upgrade.name}`, -upgrade.price, "site")
  } else {
    if (state.cash < upgrade.price) return fail(shortfall("bank", upgrade.name, upgrade.price))
    state.cash -= upgrade.price
    recordTransaction(state, `AutoTap · ${upgrade.name}`, -upgrade.price, "bank")
  }
  state.ownedUpgrades.add(upgrade.id)
  pushEvent(state, { type: "purchase", item: upgrade.name, cost: upgrade.price })
  // SDK calls are fixed when a program starts, so every bot needs a fresh start to see them.
  if (isSdkUpgrade(upgrade)) {
    for (const device of state.devices) if (device.bot !== null) requestBotRestart(ctx, device)
  }
  checkMilestones(ctx, state)
  state.dirty = true
  return ok()
}

function isSdkUpgrade(upgrade: UpgradeDef): boolean {
  return upgrade.id === "sdk.timing" || upgrade.id === "sdk.storage" || upgrade.id === "sdk.fleet"
}

// ---------------------------------------------------------------------------------------
// Programs, power, reset and input
// ---------------------------------------------------------------------------------------

function saveProgram(ctx: FarmContext, command: { programId?: string; name: string; source: string }): CommandResult {
  const state = ctx.state
  if (typeof command.name !== "string") return fail("A program name must be text.")
  if (typeof command.source !== "string") return fail("A program source must be text.")
  const name = command.name.trim().slice(0, MAX_PROGRAM_NAME)
  if (name.length === 0) return fail("A program name cannot be empty.")
  const limit = codeLimit(state)
  if (command.source.length > limit) {
    return fail(`Program is ${command.source.length} characters; the limit is ${limit}. Buy a script upgrade.`)
  }

  let program: Program | undefined
  if (command.programId !== undefined) {
    program = typeof command.programId === "string" ? state.programs.get(command.programId) : undefined
    if (program === undefined) return fail("No such program.")
  }
  if (program === undefined) {
    const id = `prog_${state.nextProgramNumber++}`
    program = {
      id,
      name,
      source: command.source,
      storage: {},
      diagnostics: [],
      revision: 0,
      checking: true,
    }
    state.programs.set(id, program)
  } else {
    program.name = name
    program.source = command.source
    program.checking = true
    program.diagnostics = []
  }
  program.revision++
  for (const device of state.devices) {
    if (device.programId === program.id && device.bot !== null) requestBotRestart(ctx, device)
  }
  scheduleProgramCheck(ctx, program)
  state.dirty = true
  return ok(program.id)
}

function deleteProgram(ctx: FarmContext, programId: unknown): CommandResult {
  const state = ctx.state
  if (typeof programId !== "string" || !state.programs.has(programId)) return fail("No such program.")
  state.programs.delete(programId)
  state.fleet.delete(programId)
  for (const device of state.devices) {
    if (device.programId === programId) attachBot(ctx, device, null)
  }
  state.dirty = true
  return ok()
}

function assignProgram(ctx: FarmContext, command: { deviceId: string; programId: string | null }): CommandResult {
  const device = deviceOf(ctx, command.deviceId)
  if (device === undefined) return fail("No such device.")
  if (device.id === "personal") return fail("Your own tab runs no bots; play it yourself.")
  if (!ctx.state.account.extension) return fail("Install the AutoTap extension first.")
  const programId = command.programId
  if (programId !== null) {
    if (typeof programId !== "string" || !ctx.state.programs.has(programId)) return fail("No such program.")
  }
  attachBot(ctx, device, programId)
  return ok()
}

function setPower(ctx: FarmContext, command: { deviceId: string; on: boolean }): CommandResult {
  const device = deviceOf(ctx, command.deviceId)
  if (device === undefined) return fail("No such device.")
  if (typeof command.on !== "boolean") return fail("Power must be true or false.")
  device.power = command.on
  if (!command.on) {
    device.manualHeld = 0
    device.manualPressed = 0
  }
  ctx.state.dirty = true
  return ok()
}

function resetDevice(ctx: FarmContext, deviceId: unknown): CommandResult {
  const state = ctx.state
  const device = deviceOf(ctx, deviceId)
  if (device === undefined) return fail("No such device.")
  if (device.id === "personal") return fail("Your own tab never gets suspended.")
  if (device.resetTicksLeft > 0) return fail(`${device.name} is already resetting.`)
  if (device.suspicion < SUSPICION_LIMIT) return fail(`${device.name} is not suspended.`)
  const model = modelFor(ctx, device)
  if (model === undefined) return fail("No such device.")
  const cost = resetCost(model)
  if (state.cash < cost) return fail(shortfall("bank", "A burner identity", cost))
  state.cash -= cost
  recordTransaction(state, "Burner identity", -cost, "bank")
  device.resetTicksLeft = RESET_TICKS
  device.ad = null
  stopBot(ctx, device)
  state.dirty = true
  return ok()
}

function input(ctx: FarmContext, command: { deviceId: string; button: string; down: boolean }): CommandResult {
  const device = deviceOf(ctx, command.deviceId)
  if (device === undefined) return fail("No such device.")
  if (typeof command.button !== "string") return fail("A button name must be text.")
  if (typeof command.down !== "boolean") return fail("Input needs down: true or false.")
  if (!device.power) return ok()

  if (command.button === "closeAd" || command.button === "clickAd") {
    if (!command.down || device.phase !== "ad" || device.ad === null) return ok()
    if (command.button === "closeAd") device.queuedClose = true
    else device.queuedClick = true
    return ok()
  }

  if (device.game === null) return fail(`${device.name} has no game to play.`)
  const def = ctx.index.games.get(device.game)
  const index = def === undefined ? -1 : def.buttons.indexOf(command.button)
  if (def === undefined || index < 0) {
    return fail(
      `Unknown button "${command.button}"${def === undefined ? "" : `; ${def.name} has ${def.buttons.join(", ")}`}.`,
    )
  }
  const mask = 1 << index
  if (command.down) {
    if (device.phase !== "playing") return ok()
    device.manualHeld |= mask
    device.manualPressed |= mask
  } else {
    device.manualHeld &= ~mask
  }
  return ok()
}
