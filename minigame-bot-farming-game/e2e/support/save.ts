import { expect, type Page } from "@playwright/test"
import type { GameId, SaveData, SiteId } from "@farm/sim"
import { dispatch, importSave, readSave, view } from "./app.ts"

export interface FleetDevice {
  readonly model: string
  readonly game?: GameId | null
  /** Point the preloaded starter script at this instance (for bot specs). */
  readonly assignStarter?: boolean
}

export interface StorySaveOptions {
  readonly cash?: number
  readonly siteBalance?: number
  /** AutoTap products bought before the save is returned. */
  readonly upgrades?: readonly string[]
  readonly devices?: readonly FleetDevice[]
}

interface EditableStory {
  beat: number
  emailCreatedTick: number | null
  growthhacksAtTick: number | null
  installTick: number | null
  sent: string[]
  suspendedOnce: boolean
  lastWarningTick: number
  cashOutLanded: boolean
}

/** A deep copy whose patched fields are writable; saves from the sim are readonly. */
export type EditableSave = {
  -readonly [K in keyof SaveData]: K extends "story" ? EditableStory : K extends "bookmarks" ? SiteId[] : SaveData[K]
}

export function editableSave(save: SaveData): EditableSave {
  return structuredClone(save) as EditableSave
}

const BOOKMARKS: readonly { readonly beat: number; readonly site: SiteId }[] = [
  { beat: 1, site: "zoomail" },
  { beat: 3, site: "playcash" },
  { beat: 5, site: "bank" },
  { beat: 9, site: "autotap-shop" },
  { beat: 10, site: "autotap" },
]

function bookmarksFor(beat: number, current: readonly SiteId[]): SiteId[] {
  const wanted = BOOKMARKS.filter((entry) => entry.beat <= beat).map((entry) => entry.site)
  return [...new Set([...current, ...wanted])]
}

function patchStory(save: EditableSave, beat: number, options: StorySaveOptions): void {
  save.story.beat = Math.max(save.story.beat, Math.min(beat, 10))
  save.story.growthhacksAtTick = null
  const sent = new Set(save.story.sent)
  if (beat >= 2) sent.add("spam")
  if (beat >= 5) sent.add("cashout-ready")
  if (beat >= 9) sent.add("growthhacks")
  save.story.sent = [...sent]
  save.bookmarks = bookmarksFor(beat, save.bookmarks)
  if (options.cash !== undefined) save.cash = options.cash
  if (options.siteBalance !== undefined) save.siteBalance = options.siteBalance
}

/**
 * Builds a version 2 save at a story beat from the live game: real commands create the
 * account/inbox/bookmarks, then money and unscripted beats are patched in. Beat 10 installs
 * the extension through the sim so the save owns a genuine starter program.
 *
 * The helper mutates the running game for beats < 10 and swaps it for a beat-9 save before
 * installing; specs import the returned save for a cold, deterministic start.
 */
export async function makeStorySave(page: Page, beat: number, options: StorySaveOptions = {}): Promise<SaveData> {
  const before = await view(page)
  if (before.account.email === null) await dispatch(page, { type: "createEmail", username: "e2e.player" })
  if (beat >= 3 && !before.account.site) await dispatch(page, { type: "joinSite" })
  if (beat >= 6 && before.account.bank === null) await dispatch(page, { type: "openBank" })
  if (beat >= 7 && !before.account.bankLinked) await dispatch(page, { type: "linkBank" })

  const draft = editableSave(await readSave(page))
  patchStory(draft, Math.min(beat, 9), options)
  if (beat < 10) return draft

  await importSave(page, draft)
  const installed = await view(page)
  if (!installed.account.extension) await dispatch(page, { type: "installExtension" })
  for (const upgrade of options.upgrades ?? []) await dispatch(page, { type: "buyUpgrade", upgrade })
  for (const device of options.devices ?? []) {
    const deviceId = await dispatch(page, { type: "buyDevice", model: device.model })
    if (deviceId === undefined) throw new Error(`buyDevice ${device.model} returned no id`)
    if (device.game !== undefined && device.game !== null) {
      await dispatch(page, { type: "setDeviceGame", deviceId, game: device.game })
    }
    if (device.assignStarter === true) {
      const program = (await view(page)).programs[0]
      if (program === undefined) throw new Error("installing the extension did not seed a starter program")
      await dispatch(page, { type: "assignProgram", deviceId, programId: program.id })
    }
  }

  const full = editableSave(await readSave(page))
  patchStory(full, 10, options)
  return full
}

/** A cold save with `count` earning instances, enough plan slots, and no bots attached. */
export async function makeFleetSave(page: Page, count: number, options: StorySaveOptions = {}): Promise<SaveData> {
  return makeStorySave(page, 10, {
    cash: 200_000,
    ...options,
    upgrades: ["rack.2", "rack.3", "rack.4", "rack.5", ...(options.upgrades ?? [])],
    devices: Array.from({ length: count }, () => ({ model: "burner", game: "hop" as const })),
  })
}

export async function expectCash(page: Page, expected: number): Promise<void> {
  await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(expected, 2)
}
