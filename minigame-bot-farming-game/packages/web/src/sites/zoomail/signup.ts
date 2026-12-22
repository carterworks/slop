/** ZooMail signup rules, mirroring the sim's createEmail validation exactly. */
export const USERNAME_PATTERN = /^[a-z0-9._]{3,20}$/

export interface UsernameCheck {
  readonly ok: boolean
  /** Player-facing message; a valid name has none. */
  readonly message: string | null
}

export function checkUsername(raw: string): UsernameCheck {
  const value = raw.trim()
  if (value === "") return { ok: false, message: "Pick a username. Any username. This one is taken." }
  if (value.length < 3) return { ok: false, message: "At least 3 characters. Be a person." }
  if (value.length > 20) return { ok: false, message: "20 characters is the limit. Nobody needs more." }
  if (!/^[a-z0-9._]+$/.test(value)) {
    return { ok: false, message: "Lowercase letters, numbers, dots and underscores only." }
  }
  return { ok: true, message: null }
}

export function addressFor(username: string): string {
  return `${username.trim()}@zoomail.net`
}

const STRENGTH: readonly { readonly upTo: number; readonly label: string }[] = [
  { upTo: 0, label: "Absurdly weak" },
  { upTo: 4, label: "Weak (the policy requires this)" },
  { upTo: 8, label: "Acceptable, allegedly" },
  { upTo: 12, label: "Strong, by ZooMail standards" },
  { upTo: Number.POSITIVE_INFINITY, label: "Suspiciously strong" },
]

export interface PasswordStrength {
  /** 0-4 filled segments. */
  readonly level: number
  readonly label: string
}

/** The password is decorative: ZooMail has no login and will not remember it. */
export function passwordStrength(password: string): PasswordStrength {
  const points = Math.min(
    4,
    (password.length >= 4 ? 1 : 0) +
      (password.length >= 8 ? 1 : 0) +
      (/[A-Z]/.test(password) ? 1 : 0) +
      (/[^A-Za-z0-9]/.test(password) ? 1 : 0),
  )
  const tier = STRENGTH[points] ?? (STRENGTH[0] as (typeof STRENGTH)[number])
  return { level: points, label: tier.label }
}
