import { Exit, Option, Tracer } from "effect"

export type SpanRecord = {
  readonly id: string
  readonly name: string
  readonly startMs: number
  readonly durationMs: number
  readonly ok: boolean
  readonly error?: string
  readonly attributes: Readonly<Record<string, string | number | boolean>>
}

const LIMIT = 400

/**
 * Finished Effect spans, newest first, kept in memory so the in-game
 * about:perf page and the e2e perf tests can read them.
 */
export function createTraceLog() {
  let spans: SpanRecord[] = []
  const listeners = new Set<() => void>()
  return {
    push(span: SpanRecord) {
      spans = [span, ...spans].slice(0, LIMIT)
      for (const l of listeners) l()
    },
    get: () => spans,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    clear() {
      spans = []
      for (const l of listeners) l()
    },
  }
}

export type TraceLog = ReturnType<typeof createTraceLog>

const scalar = (v: unknown): string | number | boolean =>
  typeof v === "number" || typeof v === "boolean" ? v : String(v)

function describeExit(exit: Exit.Exit<unknown, unknown>): string | undefined {
  if (Exit.isSuccess(exit)) return undefined
  const e = Exit.findErrorOption(exit)
  if (Option.isSome(e)) {
    const err = e.value
    return typeof err === "object" && err !== null && "_tag" in err ? String(err._tag) : String(err)
  }
  return "defect or interrupt"
}

export function recordingTracer(log: TraceLog): Tracer.Tracer {
  return Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      const end = span.end.bind(span)
      span.end = (endTime, exit) => {
        end(endTime, exit)
        if (!options.sampled) return
        const attributes: Record<string, string | number | boolean> = {}
        for (const [k, v] of span.attributes) attributes[k] = scalar(v)
        const error = describeExit(exit)
        log.push({
          id: span.spanId,
          name: span.name,
          startMs: Number(options.startTime / 1_000_000n),
          durationMs: Number(endTime - options.startTime) / 1_000_000,
          ok: error === undefined,
          ...(error === undefined ? {} : { error }),
          attributes,
        })
      }
      return span
    },
  })
}
