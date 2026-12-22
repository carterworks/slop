import { Data } from "effect"
import type { UpgradeId } from "../farm/catalog.ts"
import type { Cents } from "../lib/money.ts"

export class NotSignedIn extends Data.TaggedError("NotSignedIn")<{}> {}
export class AlreadyRegistered extends Data.TaggedError("AlreadyRegistered")<{}> {}
export class InvalidSignup extends Data.TaggedError("InvalidSignup")<{
  readonly field: "username" | "password" | "displayName"
  readonly message: string
}> {}
export class BadCredentials extends Data.TaggedError("BadCredentials")<{}> {}
export class NotAMember extends Data.TaggedError("NotAMember")<{}> {}
export class BankNotLinked extends Data.TaggedError("BankNotLinked")<{}> {}
export class BelowMinimum extends Data.TaggedError("BelowMinimum")<{ readonly minimum: number }> {}
export class InsufficientFunds extends Data.TaggedError("InsufficientFunds")<{
  readonly needed: Cents
  readonly available: Cents
}> {}
export class UpgradeUnavailable extends Data.TaggedError("UpgradeUnavailable")<{
  readonly upgrade: UpgradeId
  readonly reason: "maxed" | "locked"
}> {}
export class FarmNotOwned extends Data.TaggedError("FarmNotOwned")<{}> {}
export class CaptchaRequired extends Data.TaggedError("CaptchaRequired")<{}> {}
export class NotAdmin extends Data.TaggedError("NotAdmin")<{}> {}
export class InvalidProgram extends Data.TaggedError("InvalidProgram")<{
  readonly problems: readonly string[]
}> {}
export class UnknownAccount extends Data.TaggedError("UnknownAccount")<{
  readonly username: string
}> {}
export class NoSuchThing extends Data.TaggedError("NoSuchThing")<{ readonly what: string }> {}

export type DomainError =
  | NotSignedIn
  | AlreadyRegistered
  | InvalidSignup
  | BadCredentials
  | NotAMember
  | BankNotLinked
  | BelowMinimum
  | InsufficientFunds
  | UpgradeUnavailable
  | FarmNotOwned
  | CaptchaRequired
  | NotAdmin
  | UnknownAccount
  | InvalidProgram
  | NoSuchThing

/** In-world wording for each failure, as the relevant website would phrase it. */
export function describeError(e: DomainError): string {
  switch (e._tag) {
    case "NotSignedIn":
      return "You need to sign in with your Omnivore Account first."
    case "AlreadyRegistered":
      return "Our records show you already have an Omnivore Account. One per customer, please."
    case "InvalidSignup":
      return e.message
    case "BadCredentials":
      return "That username and password don't match our records."
    case "NotAMember":
      return "You must be a BuxBonanza member to do that!!!"
    case "BankNotLinked":
      return "Link your bank account first so we know where to send your money!!"
    case "BelowMinimum":
      return `You need at least ${e.minimum} Bux to cash out.`
    case "InsufficientFunds":
      return `Card declined: insufficient funds. You need $${(e.needed / 100).toFixed(2)} but only have $${(e.available / 100).toFixed(2)}.`
    case "UpgradeUnavailable":
      return e.reason === "maxed" ? "u already have the max level of that" : "u need FARMhand first"
    case "FarmNotOwned":
      return "FARMhand is not installed."
    case "CaptchaRequired":
      return "Human verification required. Payouts are paused until you verify."
    case "NotAdmin":
      return "403 Forbidden: you are not the administrator of the Internet."
    case "InvalidProgram":
      return `ur rules wont run: ${e.problems.join("; ")}`
    case "UnknownAccount":
      return `There's no Omnivore Account called ${e.username} on this computer.`
    case "NoSuchThing":
      return `Not found: ${e.what}`
  }
}
