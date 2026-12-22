import type { SaveData } from "./save-types.ts"

export interface FarmBotView {
  readonly state: string
  readonly lastError: string | null
  readonly lagFrames: number
  readonly logs: readonly string[]
}

export interface FarmDeviceView {
  readonly id: string
  readonly name: string
  readonly model: string
  readonly game: string | null
  readonly programId: string | null
  readonly modules: readonly string[]
  readonly slots: number
  readonly status: string
  readonly score: number
  readonly best: number
  readonly sessions: number
  readonly adsCompleted: number
  readonly earnings: number
  readonly earningsPerMinute: number
  readonly suspicion: number
  readonly resetTicksLeft: number
  readonly bot: FarmBotView | null
}

export interface FarmDiagnostic {
  readonly message: string
  readonly line: number
  readonly column: number
}

export interface FarmProgramView {
  readonly id: string
  readonly name: string
  readonly source: string
  readonly diagnostics: readonly FarmDiagnostic[]
}

export interface FarmAdView {
  readonly seed: number
  readonly durationTicks: number
  readonly elapsedTicks: number
  readonly closable: boolean
  readonly network: string
}

export interface FarmScreen {
  readonly game: string
  readonly phase: "game" | "over" | "ad"
  readonly state: unknown
  readonly ad: FarmAdView | null
  readonly score: number
  readonly phaseTicks: number
}

export interface FarmStats {
  readonly adsCompleted: number
  readonly adsRejected: number
  readonly sessions: number
  readonly bestScores: Readonly<Record<string, number>>
}

export interface FarmView {
  readonly tick: number
  readonly cash: number
  readonly lifetimeEarnings: number
  readonly earningsPerMinute: number
  readonly revenueHistory: readonly number[]
  readonly rackSlots: number
  readonly ipCapacity: number
  readonly codeLimit: number
  readonly sdk: readonly string[]
  readonly devices: readonly FarmDeviceView[]
  readonly programs: readonly FarmProgramView[]
  readonly ownedGames: readonly string[]
  readonly ownedUpgrades: readonly string[]
  readonly milestones: readonly string[]
  readonly stats: FarmStats
}

export type FarmCommand = { readonly type: string } & Readonly<Record<string, unknown>>

export interface FarmCommandResult {
  readonly ok: boolean
  readonly error?: string
  readonly id?: string
}

export interface FarmGame {
  readonly catalog: unknown
  view(): FarmView
  screen(deviceId: string): FarmScreen | null
  observation(deviceId: string): unknown
  dispatch(command: FarmCommand): FarmCommandResult
  advance(ticks: number): Promise<void>
  checkProgram(source: string): Promise<readonly FarmDiagnostic[]>
  save(): Promise<SaveData>
  dispose(): Promise<void>
}

declare global {
  interface Window {
    farm?: {
      game: FarmGame
      ready: Promise<void>
    }
    /** Set by the e2e helpers to detect when a new game instance replaced the old one. */
    farmBeforeImport?: FarmGame
    /** Minimum bird velocity sampled by the touch test while the round runs. */
    e2eMinBirdVy?: number
  }
}
