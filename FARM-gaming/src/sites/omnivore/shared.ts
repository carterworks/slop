import { simDateFormat } from "../../lib/simdate.ts"
export const HOST = "omnivore.com"

export const longDate = simDateFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
})

export type Credentials = { readonly username: string; readonly password: string }

export const signInCommand = (v: Credentials) => ({ type: "signIn" as const, ...v })

export function hostOf(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}
