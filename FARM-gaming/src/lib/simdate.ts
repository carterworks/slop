/** The simulated internet is always 2006. Real month, day and time; fake year. */
export const SIM_YEAR = 2006

export function simDate(value: number | Date): Date {
  const d = new Date(value)
  d.setFullYear(SIM_YEAR)
  return d
}

/** Drop-in for `new Intl.DateTimeFormat` that formats in the sim year. */
export function simDateFormat(locale: string, options: Intl.DateTimeFormatOptions) {
  const fmt = new Intl.DateTimeFormat(locale, options)
  return { format: (value: number | Date) => fmt.format(simDate(value)) }
}
