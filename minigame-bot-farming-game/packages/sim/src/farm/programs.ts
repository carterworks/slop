import type { FarmContext, Program } from "./types.ts"

/**
 * Re-checks `program.source` in the background. A result that arrives after the source
 * changed again is dropped (revision), and `checking` blocks deployment until it lands.
 */
export function scheduleProgramCheck(ctx: FarmContext, program: Program): Promise<void> {
  const revision = program.revision
  program.checking = true
  return ctx.bots
    .check(program.source)
    .then((diagnostics) => {
      if (program.revision !== revision) return
      program.checking = false
      program.diagnostics = diagnostics.map((diagnostic) => ({ ...diagnostic }))
      ctx.state.dirty = true
    })
    .catch((error: unknown) => {
      if (program.revision !== revision) return
      program.checking = false
      const message = error instanceof Error ? error.message : String(error)
      program.diagnostics = [{ message, line: 1, column: 1 }]
      ctx.state.dirty = true
    })
}
