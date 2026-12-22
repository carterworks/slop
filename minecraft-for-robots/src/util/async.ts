export class AbortError extends Error {
  constructor(message = "canceled") {
    super(message)
    this.name = "AbortError"
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof AbortError || (error instanceof Error && error.name === "AbortError")
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError())
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new AbortError())
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new AbortError()
}

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  onTimeout?: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.()
      reject(new Error(message))
    }, ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function abortable<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  onAbort?: () => void,
): Promise<T> {
  if (signal.aborted) {
    onAbort?.()
    throw new AbortError()
  }
  return new Promise<T>((resolve, reject) => {
    const onSignalAbort = () => {
      try {
        onAbort?.()
      } finally {
        reject(new AbortError())
      }
    }
    signal.addEventListener("abort", onSignalAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onSignalAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onSignalAbort)
        reject(error)
      },
    )
  })
}
