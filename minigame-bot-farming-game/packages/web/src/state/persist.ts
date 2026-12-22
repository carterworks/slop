import type { SaveData } from "@farm/sim"
import { decodeSave } from "@farm/sim/schema"

export const SAVE_KEY = "clickfarm.save.v1"
/** Raw copy of a save that failed to load, kept before a fresh farm can overwrite it. */
export const BACKUP_KEY = "clickfarm.save.v1.bak"

export interface LoadedSave {
  readonly save: SaveData | null
  /** A save existed but could not be decoded. */
  readonly corrupt: boolean
  /** Why decoding failed; shown in the fallback toast. */
  readonly error?: string
}

export function loadSave(): LoadedSave {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(SAVE_KEY)
  } catch {
    return { save: null, corrupt: false }
  }
  if (!raw) return { save: null, corrupt: false }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { save: null, corrupt: true, error: "The save is not valid JSON." }
  }
  const decoded = decodeSave(parsed)
  if (!decoded.ok) return { save: null, corrupt: true, error: decoded.error }
  return { save: decoded.save, corrupt: false }
}

export function decodeSaveText(text: string): LoadedSave {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { save: null, corrupt: true, error: "That file is not valid JSON." }
  }
  const decoded = decodeSave(parsed)
  if (!decoded.ok) return { save: null, corrupt: true, error: decoded.error }
  return { save: decoded.save, corrupt: false }
}

export function writeSave(data: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data))
  } catch {
    // Storage full or blocked: the run continues in memory.
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY)
  } catch {
    // Best-effort.
  }
}

/**
 * Copies the stored save aside before booting fresh. The autosave timer would otherwise
 * overwrite the player's real farm within ten seconds of a failed load.
 */
export function backupSave(): void {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (raw !== null) localStorage.setItem(BACKUP_KEY, raw)
  } catch {
    // Storage is blocked; there is nothing to preserve.
  }
}

export function backupText(): string | null {
  try {
    return localStorage.getItem(BACKUP_KEY)
  } catch {
    return null
  }
}

export function hasStoredSave(): boolean {
  try {
    return localStorage.getItem(SAVE_KEY) !== null
  } catch {
    return false
  }
}
