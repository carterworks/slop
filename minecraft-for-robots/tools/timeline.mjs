// Turns fleet transcripts into a run timeline for the map video overlay. Zero
// dependencies, like map.mjs, so the NixOS module can run both from the store.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

// Kinds worth showing in the chat feed. Joins and leaves stay in the timeline
// but would crowd out the messages a viewer actually reads.
export const FEED_KINDS = new Set(["chat", "whisper", "death", "kick"])

// A small, stable vocabulary of progress steps. The title is the vanilla
// advancement that step completes, so a derived milestone reads like the toast
// a player would have seen in game.
export const MILESTONES = [
  { id: "logs", label: "LOGS", title: "GETTING WOOD", matches: (name) => /_(log|stem|hyphae)$/.test(name) },
  { id: "table", label: "TABLE", title: "BENCHMARKING", matches: (name) => name === "crafting_table" },
  { id: "wooden_pickaxe", label: "WOOD", title: "TIME TO MINE!", matches: (name) => name === "wooden_pickaxe" },
  { id: "stone_pickaxe", label: "STONE", title: "GETTING AN UPGRADE", matches: (name) => name === "stone_pickaxe" },
  { id: "iron_ingot", label: "IRON", title: "ACQUIRE HARDWARE", matches: (name) => name === "iron_ingot" },
  { id: "iron_pickaxe", label: "PICK", title: "ISN'T IT IRON PICK", matches: (name) => name === "iron_pickaxe" },
]

const ACHIEVEMENT = /^(\S+) has (?:made the advancement|completed the challenge|reached the goal) \[(.+)\]$/
const JOINED = /^(\S+) joined the game$/
const LEFT = /^(\S+) left the game$/
const DEATH =
  /\b(was slain|was shot|was blown up|blew up|drowned|died|fell|hit the ground|burned|went up in flames|tried to swim in lava|withered away|starved to death|suffocated|was pricked|froze to death|was struck by lightning|was impaled|was squashed|cactus)\b/
const PLAYER_NAME = /^[A-Za-z0-9_]{1,16}$/

// Vanilla death messages lead with the victim's name.
function deathVictim(text) {
  const [first] = text.split(" ")
  return PLAYER_NAME.test(first) ? first : null
}

function touchedItems(row) {
  const names = []
  if (row.type === "craft" && typeof row.item === "string") names.push(row.item)
  if (row.type === "mined" && typeof row.block === "string") names.push(row.block)
  if (row.type === "placed" && typeof row.name === "string") names.push(row.name)
  if (row.type === "furnace-taken" && typeof row.taken?.name === "string") names.push(row.taken.name)
  if (row.type === "inv" && Array.isArray(row.items)) {
    for (const item of row.items) if (typeof item?.name === "string") names.push(item.name)
  }
  return names.map((name) => name.replace(/^minecraft:/, ""))
}

// The vanilla English text for the kicks a fleet actually runs into; any other
// key is shown raw with its arguments.
const KICK_REASONS = {
  "multiplayer.disconnect.duplicate_login": "You logged in from another location",
  "multiplayer.disconnect.kicked": "Kicked by an operator",
  "multiplayer.disconnect.idling": "You have been idle for too long!",
  "multiplayer.disconnect.server_shutdown": "Server closed",
}

function simplifyNbt(tag) {
  if (tag?.type === "compound") {
    return Object.fromEntries(Object.entries(tag.value).map(([key, value]) => [key, simplifyNbt(value)]))
  }
  if (tag?.type === "list") return tag.value.value.map((value) => simplifyNbt({ type: tag.value.type, value }))
  if (tag && typeof tag === "object" && "type" in tag && "value" in tag) return tag.value
  return tag
}

function componentText(component) {
  if (typeof component === "string") return component
  if (Array.isArray(component)) return component.map(componentText).join("")
  if (!component || typeof component !== "object") return ""
  let text = typeof component.text === "string" ? component.text : ""
  if (typeof component.translate === "string") {
    const args = (Array.isArray(component.with) ? component.with : []).map(componentText)
    text += KICK_REASONS[component.translate] ?? (args.length ? `${component.translate} (${args.join(", ")})` : component.translate)
  }
  return text + componentText(component.extra ?? [])
}

// Older servers send kick reasons as JSON text; 26.1 sends an NBT compound,
// which older fleet.mjs versions logged as is.
function kickReason(reason) {
  if (typeof reason !== "string") return componentText(simplifyNbt(reason)) || "unknown"
  try {
    return componentText(JSON.parse(reason)) || reason
  } catch {
    return reason
  }
}

// Reads every JSONL transcript in a directory and returns one ordered timeline.
export function readTimeline(transcripts) {
  if (!existsSync(transcripts)) return []
  const rows = []
  for (const file of readdirSync(transcripts).filter((name) => name.endsWith(".jsonl")).sort()) {
    for (const line of readFileSync(join(transcripts, file), "utf8").split("\n")) {
      if (!line.trim()) continue
      try {
        rows.push(JSON.parse(line))
      } catch {
        // A half-written line is not worth failing the video over.
      }
    }
  }
  return parseTimeline(rows)
}

export function parseTimeline(rows) {
  // Scripts write transcripts in parallel, so file order is not time order.
  // Derive milestones from the earliest row that shows each step.
  const ordered = rows
    .filter((row) => typeof row?.ts === "string" && Number.isFinite(Date.parse(row.ts)))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  const usernames = new Map()
  for (const row of ordered) {
    if (row?.type === "bot.spawn" && typeof row.bot === "string" && typeof row.username === "string") {
      usernames.set(row.bot, row.username)
    }
  }
  // Multiple bots hear the same death announcement; remember when each victim
  // died so the generic bot.death row does not add a second line.
  const announcedDeaths = new Map()
  for (const row of ordered) {
    if (row.type !== "system" || typeof row.message !== "string") continue
    const text = row.message.trim()
    const victim = DEATH.test(text) ? deathVictim(text) : null
    if (!victim) continue
    const times = announcedDeaths.get(victim) ?? []
    times.push(Date.parse(row.ts))
    announcedDeaths.set(victim, times)
  }
  const nameOf = (row) => (typeof row.bot !== "string" ? undefined : usernames.get(row.bot) ?? row.bot)
  const seen = new Set()
  const events = []

  const add = (row, event) => {
    const at = Date.parse(row.ts)
    if (!Number.isFinite(at)) return
    events.push({ at, ts: new Date(at).toISOString(), ...event })
  }

  for (const row of ordered) {
    if (!row || typeof row.type !== "string") continue
    const name = nameOf(row)

    if (row.type === "chat" || row.type === "whisper") {
      if (typeof row.message !== "string" || row.message.length === 0) continue
      add(row, { kind: row.type, bot: name, from: row.from, text: row.message })
    } else if (row.type === "system") {
      const text = typeof row.message === "string" ? row.message.trim() : ""
      if (!text) continue
      const achievement = ACHIEVEMENT.exec(text)
      const joined = JOINED.exec(text)
      const left = LEFT.exec(text)
      if (achievement) {
        if (seen.has(achievement[2])) continue
        seen.add(achievement[2])
        add(row, { kind: "achievement", bot: achievement[1], title: achievement[2] })
      } else if (joined) {
        add(row, { kind: "join", bot: joined[1], text })
      } else if (left) {
        add(row, { kind: "leave", bot: left[1], text })
      } else if (DEATH.test(text)) {
        add(row, { kind: "death", bot: deathVictim(text) ?? name, text })
      }
    } else if (row.type === "achievement") {
      if (typeof row.title !== "string" || row.title.length === 0) continue
      seen.add(row.title)
      add(row, { kind: "achievement", bot: name, title: row.title })
    } else if (row.type === "milestone") {
      if (typeof row.title !== "string" || row.title.length === 0) continue
      seen.add(row.title)
      add(row, { kind: "milestone", bot: name, title: row.title })
    } else if (row.type === "bot.spawn") {
      add(row, { kind: "join", bot: name, text: `${name ?? "bot"} joined the game` })
    } else if (row.type === "bot.death") {
      const at = Date.parse(row.ts)
      const announced = [name, row.bot]
        .filter((candidate) => typeof candidate === "string")
        .flatMap((candidate) => announcedDeaths.get(candidate) ?? [])
      if (announced.some((time) => Math.abs(time - at) <= 3000)) continue
      add(row, { kind: "death", bot: name, text: `${name ?? "bot"} died` })
    } else if (row.type === "bot.kicked") {
      add(row, { kind: "kick", bot: name, text: `${name ?? "bot"} was kicked: ${kickReason(row.reason)}` })
    } else if (row.type === "bot.end") {
      add(row, { kind: "leave", bot: name, text: `${name ?? "bot"} left the game` })
    }

    const touched = touchedItems(row)
    for (const milestone of MILESTONES) {
      if (seen.has(milestone.title) || !touched.some(milestone.matches)) continue
      seen.add(milestone.title)
      add(row, { kind: "milestone", bot: name, title: milestone.title, milestone: milestone.id })
    }
  }

  return dedupe(events)
}

// The helper can hear the same line twice, once as a chat event and once as a
// system message, and several bots hear the same death. Collapse identical
// lines a second apart even when another event arrived in between.
function dedupe(events) {
  const unique = []
  for (const event of events) {
    const text = event.text ?? event.title
    let duplicate = false
    for (let index = unique.length - 1; index >= 0; index--) {
      const previous = unique[index]
      if (event.at - previous.at >= 1000) break
      if (previous.kind === event.kind && (previous.text ?? previous.title) === text) {
        duplicate = true
        break
      }
    }
    if (!duplicate) unique.push(event)
  }
  return unique
}

// Everything at or before the frame's timestamp, optionally limited to a
// lookback window. Never returns an event the frame has not reached yet.
export function eventsBefore(events, at, seconds = Infinity) {
  const from = at - seconds * 1000
  return events.filter((event) => event.at <= at && event.at >= from)
}
