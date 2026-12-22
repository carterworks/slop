import { appendFileSync } from "node:fs"
import { createRequire } from "node:module"
import { setTimeout as delay } from "node:timers/promises"
import mineflayer from "mineflayer"

const require = createRequire(import.meta.url)
const pathfinder = require("mineflayer-pathfinder")
const collectblock = require("mineflayer-collectblock")
const tool = require("mineflayer-tool")
const pvp = require("mineflayer-pvp")
// prismarine-chat is mineflayer's own dependency, so resolve it from there.
const prismarineChat = createRequire(require.resolve("mineflayer"))("prismarine-chat")

export const { Movements, goals } = pathfinder
export const bots = new Map()
export const server = {
  host: process.env.MC_HOST || "127.0.0.1",
  port: Number(process.env.MC_PORT || 25565),
  version: process.env.MC_VERSION || undefined,
  auth: process.env.MC_AUTH || "offline",
  maxBots: Number(process.env.FLEET_MAX_BOTS || 6),
}

const transcript = process.env.FLEET_TRANSCRIPT
const prefix = process.env.FLEET_USERNAME_PREFIX || "bot_"
let lastChat = { key: "", at: 0 }

export function log(event) {
  if (!transcript) return
  try {
    appendFileSync(transcript, `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`)
  } catch {
    // Logging must never break a bot script.
  }
}

export function sleep(ms) {
  return delay(ms)
}

// Kick reasons arrive as raw text components (NBT on 26.1), which stringify
// as [object Object].
function reasonText(bot, reason) {
  try {
    return prismarineChat(bot.registry).fromNotch(reason).toString() || String(reason)
  } catch {
    return typeof reason === "string" ? reason : JSON.stringify(reason)
  }
}

function logChat(botName, from, message, whisper = false) {
  const key = `${from}\u0000${message}`
  const now = Date.now()
  if (key === lastChat.key && now - lastChat.at < 1000) return
  lastChat = { key, at: now }
  log({ type: whisper ? "whisper" : "chat", bot: botName, from, message })
}

function position(entity) {
  if (!entity) return undefined
  return {
    x: Math.round(entity.position.x * 100) / 100,
    y: Math.round(entity.position.y * 100) / 100,
    z: Math.round(entity.position.z * 100) / 100,
  }
}

function loadDefaults(bot) {
  bot.loadPlugin(pathfinder.pathfinder)
  bot.loadPlugin(collectblock.plugin)
  bot.loadPlugin(tool.plugin)
  bot.loadPlugin(pvp.plugin)
  const movements = new Movements(bot)
  movements.canDig = false
  movements.allow1by1towers = false
  bot.pathfinder.setMovements(movements)
}

export async function createBot(name, options = {}) {
  if (!/^[a-z0-9_]{1,11}$/.test(name)) {
    throw new Error("bot name must match /^[a-z0-9_]{1,11}$/ (lowercase letters, digits, underscore)")
  }
  if (bots.size >= server.maxBots) {
    throw new Error(`fleet cap reached (${bots.size}/${server.maxBots}); reuse a bot or raise FLEET_MAX_BOTS`)
  }
  const username = (options.username || `${prefix}${name}`).slice(0, 16)
  const bot = mineflayer.createBot({
    host: server.host,
    port: server.port,
    version: server.version,
    auth: server.auth,
    username,
    viewDistance: "normal",
    hideErrors: true,
    respawn: true,
    ...options,
  })
  bots.set(name, bot)

  const pluginsReady = new Promise((resolve, reject) => {
    bot.once("inject_allowed", () => {
      try {
        loadDefaults(bot)
        log({ type: "bot.plugins", bot: name, username })
        resolve()
      } catch (error) {
        log({ type: "bot.plugin-error", bot: name, error: error.message })
        reject(error)
      }
    })
  })
  bot.on("chat", (from, message) => logChat(name, from, message))
  bot.on("whisper", (from, message) => logChat(name, from, message, true))
  // Player chat arrives here too; the chat handler already logged it.
  bot.on("message", (message) => {
    if (message?.translate === "chat.type.text") return
    const text = message?.toString?.() ?? ""
    if (text.trim()) log({ type: "system", bot: name, message: text })
  })
  bot.on("death", () => log({ type: "bot.death", bot: name, position: position(bot.entity) }))
  bot.on("kicked", (reason) => log({ type: "bot.kicked", bot: name, reason: reasonText(bot, reason) }))
  bot.on("error", (error) => log({ type: "bot.error", bot: name, error: error.message }))
  bot.on("end", (reason) => {
    log({ type: "bot.end", bot: name, reason })
    bots.delete(name)
  })
  bot.on("spawn", () => log({ type: "bot.respawn", bot: name, position: position(bot.entity) }))

  const spawned = new Promise((resolve, reject) => {
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => {
      try {
        bot.quit("spawn timeout")
      } catch {}
      finish(new Error(`${username} did not spawn within ${options.spawnTimeoutMs ?? 30000}ms`))
    }, options.spawnTimeoutMs ?? 30000)
    bot.once("spawn", () => finish())
    bot.once("error", (error) => finish(error))
    bot.once("kicked", (reason) => finish(new Error(`kicked: ${reasonText(bot, reason)}`)))
    bot.once("end", (reason) => finish(new Error(`connection ended: ${reason}`)))
  })

  await Promise.all([spawned, pluginsReady])
  await bot.waitForChunksToLoad().catch(() => undefined)
  log({ type: "bot.spawn", bot: name, username, position: position(bot.entity), gamemode: bot.game.gameMode })
  return bot
}

export async function shutdown() {
  for (const bot of bots.values()) {
    try {
      bot.quit("script finished")
    } catch {
      // Already disconnected.
    }
  }
  bots.clear()
  await sleep(500)
}
