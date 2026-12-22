export interface ErrorReporterOptions {
  readonly now?: () => number
  /** Repeat window for the same message. */
  readonly windowMs?: number
}

/**
 * Deduplicates a fault that repeats every frame: one report per distinct message, at most
 * once per window. Without it a rendering bug would toast 60x/second.
 */
export const createErrorReporter = (
  sink: (error: unknown) => void,
  options: ErrorReporterOptions = {},
): ((error: unknown) => void) => {
  const now = options.now ?? (() => performance.now())
  const windowMs = options.windowMs ?? 1000
  let last: { readonly message: string; readonly at: number } | null = null
  return (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error)
    const at = now()
    if (last !== null && last.message === message && at - last.at < windowMs) return
    last = { message, at }
    sink(error)
  }
}
