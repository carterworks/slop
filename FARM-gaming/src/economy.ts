import { bux, cents, dollars, type Bux, type Cents } from "./lib/money.ts"

/** Every tunable number for game balance lives here. `economy.test.ts` guards the pacing. */
export const ECONOMY = {
  signupBonusBux: bux(250),
  bankWelcome: dollars(1),
  buxPerDollar: 100,
  /** Whole percent, so the fee is integer math: a float 0.1 floors 530 Bux to $4.76. */
  cashoutFeePercent: 10,
  minCashout: bux(500),
  autoCashAt: bux(1000),
  /** Bot games between human checks, unless CAPTCHA Crusher is owned. */
  captchaEvery: 14,
  /** Bots earn a little less than humans: BuxBonanza "adjusts" suspicious scores. */
  botPayoutFactor: 0.85,
  vipInviteAt: dollars(1500),
} as const

export function cashoutValue(amount: Bux): Cents {
  const centsPerDollarAfterFee = 100 - ECONOMY.cashoutFeePercent
  return cents(Math.floor((amount * centsPerDollarAfterFee) / ECONOMY.buxPerDollar))
}
