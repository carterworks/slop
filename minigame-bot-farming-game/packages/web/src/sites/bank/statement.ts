import { formatMoney } from "../../format.ts"

const MINUTES_PER_DAY = 24 * 60
/** The bank opens at 09:00 on Day 1; one game minute is one bank minute. */
const OPENING_MINUTE = 9 * 60

const pad = (value: number): string => String(value).padStart(2, "0")

/** "Day 2, 09:14" — ticks are game time, so a statement never depends on the wall clock. */
export function formatBankDate(tick: number): string {
  const total = OPENING_MINUTE + Math.floor(Math.max(0, tick) / 60)
  const day = 1 + Math.floor(total / MINUTES_PER_DAY)
  const minutes = total % MINUTES_PER_DAY
  return `Day ${day}, ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

export function maskAccount(accountNumber: string): string {
  if (accountNumber.length < 4) return "••••"
  return `••••${accountNumber.slice(-4)}`
}

export interface StatementEntry {
  readonly tick: number
  readonly label: string
  readonly amount: number
}

export interface StatementInput {
  readonly accountNumber: string
  readonly entries: readonly StatementEntry[]
  readonly openingBalance: number
  readonly closingBalance: number
  readonly fromTick: number
  readonly toTick: number
}

/** A downloadable plain-text statement; the bank has not discovered PDFs and will not be told. */
export function statementText(input: StatementInput): string {
  const lines: string[] = [
    "NEIGHBORLY BANK & TRUST",
    "Est. 1887",
    "",
    "STATEMENT OF ACCOUNT",
    "Checking · Primary",
    `Account: ${maskAccount(input.accountNumber)}`,
    `Period: ${formatBankDate(input.fromTick)} – ${formatBankDate(input.toTick)}`,
    `Opening balance: ${formatMoney(input.openingBalance)}`,
    "",
    "DATE                 DESCRIPTION                              AMOUNT      BALANCE",
    "-".repeat(84),
  ]
  let balance = input.openingBalance
  for (const entry of input.entries) {
    balance += entry.amount
    const signed = `${entry.amount >= 0 ? "+" : "-"}${formatMoney(Math.abs(entry.amount))}`
    lines.push(
      `${formatBankDate(entry.tick).padEnd(20)} ${entry.label.slice(0, 40).padEnd(40)} ${signed.padStart(10)}  ${formatMoney(balance).padStart(10)}`,
    )
  }
  lines.push(
    "-".repeat(84),
    `Closing balance: ${formatMoney(input.closingBalance)}`,
    "",
    "Deposits insured by the Neighborly Pinky Promise.",
    "This statement is provided for your records and for nobody else's.",
    "If you believe this statement is wrong, it is not.",
    "",
    "Member, Neighborly Bank Group. Equal Housing Lender (we are not a lender).",
  )
  return lines.join("\n")
}
