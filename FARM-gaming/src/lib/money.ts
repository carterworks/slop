/** Integer cents. Never store dollars as floats. */
export type Cents = number & { readonly __cents: unique symbol }
/** BuxBonanza points. A separate brand so they can't be added to cents by accident. */
export type Bux = number & { readonly __bux: unique symbol }

// Non-finite input becomes 0: NaN in a balance would survive into the save as null.
const finite = (n: number) => (Number.isFinite(n) ? n : 0)
export const cents = (n: number): Cents => Math.round(finite(n)) as Cents
export const dollars = (n: number): Cents => Math.round(finite(n) * 100) as Cents
export const bux = (n: number): Bux => Math.max(0, Math.round(finite(n))) as Bux

export const addCents = (a: Cents, b: Cents): Cents => (a + b) as Cents
export const subCents = (a: Cents, b: Cents): Cents => (a - b) as Cents
export const addBux = (a: Bux, b: Bux): Bux => (a + b) as Bux
export const subBux = (a: Bux, b: Bux): Bux => (a - b) as Bux

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const grouped = new Intl.NumberFormat("en-US")

export const formatCents = (c: Cents) => usd.format(c / 100)
export const formatBux = (b: Bux) => `${grouped.format(b)} Bux`
export const formatNumber = (n: number) => grouped.format(n)
