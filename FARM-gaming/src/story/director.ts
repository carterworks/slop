import { ECONOMY } from "../economy.ts"
import { UPGRADES } from "../farm/catalog.ts"
import { formatCents } from "../lib/money.ts"
import type { WorldEvent } from "../world/commands.ts"
import { deliver } from "../world/commands.ts"
import type { Mail, MailParams, Millis, Profile, ScheduledMail } from "../world/types.ts"
import type { MailTemplateId, StoryFlag } from "./mails.ts"

const SECOND = 1000

const setFlag = (p: Profile, flag: StoryFlag, now: Millis): Profile =>
  p.story.flags[flag]
    ? p
    : { ...p, story: { ...p.story, flags: { ...p.story.flags, [flag]: now } } }

const has = (p: Profile, flag: StoryFlag) => p.story.flags[flag] !== undefined

const schedule = (
  p: Profile,
  template: MailTemplateId,
  delayMs: number,
  now: Millis,
  params: MailParams = {},
): Profile => {
  const item: ScheduledMail = { template, params, deliverAt: now + delayMs }
  return { ...p, story: { ...p.story, queue: [...p.story.queue, item] } }
}

const RECEIPT_NOTES: Partial<Record<string, string>> = {
  farmhand: "click DOWNLOAD on the shop page to install. ur browser will ask if u trust us. u do",
  hunter2: "u did it. i honestly didnt think anyone would. check ur inbox",
}

/**
 * The story director. Given what just happened, decides what mail the player
 * gets and when. Pure: (profile, events, now) -> profile.
 */
const DUKE_AFTER = 300 * SECOND

export function direct(profile: Profile, events: readonly WorldEvent[], now: Millis): Profile {
  let p = profile
  for (const e of events) {
    switch (e.type) {
      case "signedUp":
        p = schedule(p, "spam_bux", 12 * SECOND, now)
        p = schedule(p, "spam_ram", 70 * SECOND, now)
        p = schedule(p, "mom_fwd", 150 * SECOND, now)
        p = schedule(p, "spam_duke", DUKE_AFTER, now)
        break
      case "joinedBux":
        p = setFlag(p, "joinedBux", now)
        p = schedule(p, "omnivore_friends", 20 * SECOND, now, { name: p.user.displayName })
        break
      case "cashedOut": {
        const first = !has(p, "firstCashout")
        if (!e.auto || first) {
          p = deliverNow(p, "bank_deposit", now, {
            amount: formatCents(e.amount),
            source: "BUXBONANZA PAYOUTS LLC",
            balance: formatCents(p.bank.balance),
          })
        }
        if (first) {
          p = setFlag(p, "firstCashout", now)
          p = schedule(p, "spam_farm", 25 * SECOND, now)
          // A follow-up can't beat the Duke's first letter, which goes out DUKE_AFTER signup.
          const dukeAt = (p.story.flags.signedUp ?? now) + DUKE_AFTER
          p = schedule(p, "spam_duke_2", Math.max(40 * SECOND, dukeAt + 60 * SECOND - now), now, {
            balance: formatCents(p.bank.balance),
            last4: p.bank.accountNumber.slice(-4),
          })
        }
        break
      }
      case "purchased": {
        const u = UPGRADES[e.upgrade]
        const item = u.prices.length > 1 ? `${u.name} (level ${e.level})` : u.name
        p = deliverNow(p, "farm_receipt", now, {
          order: String(10000 + p.mail.length * 7),
          item,
          amount: formatCents(e.price),
          note:
            RECEIPT_NOTES[e.upgrade] ??
            "installed automatically. no restart needed. we are professionals",
        })
        p = deliverNow(p, "bank_purchase", now, {
          amount: formatCents(e.price),
          merchant: "B0TFARM DIGITAL GOODS",
          balance: formatCents(p.bank.balance),
        })
        if (e.upgrade === "farmhand") p = setFlag(p, "boughtFarm", now)
        break
      }
      case "installed":
        p = setFlag(p, "installedFarm", now)
        p = deliverNow(p, "farm_quickstart", now)
        break
      case "gamePaid":
        if (e.by === "bot" && !has(p, "firstBotGame")) {
          p = setFlag(p, "firstBotGame", now)
          p = schedule(p, "brenda_suspects", 90 * SECOND, now)
          p = setFlag(p, "brendaSuspects", now)
        }
        break
      case "captchaRequired":
        if (!has(p, "captchaWarned")) {
          p = setFlag(p, "captchaWarned", now)
          p = deliverNow(p, "bux_captcha", now)
        } else if (!has(p, "kevinEscalates")) {
          p = setFlag(p, "kevinEscalates", now)
          p = deliverNow(p, "kevin_escalates", now)
        }
        break
      case "won":
        p = setFlag(p, "won", now)
        p = schedule(p, "won", 3 * SECOND, now, { name: p.user.displayName })
        p = schedule(p, "mom_won", 90 * SECOND, now)
        break
      case "mailArrived":
        break
    }
  }
  return milestones(p, now)
}

function milestones(profile: Profile, now: Millis): Profile {
  let p = profile
  const botGames = p.bux?.botGamesPlayed ?? 0
  if (!has(p, "momJob") && botGames >= 25) {
    p = setFlag(p, "momJob", now)
    p = schedule(p, "mom_job", 30 * SECOND, now)
  }
  if (!has(p, "forumFame") && botGames >= 60) {
    p = setFlag(p, "forumFame", now)
    p = schedule(p, "forum_fame", 15 * SECOND, now)
  }
  if (!has(p, "fraudWarned") && (p.bux?.cashouts ?? 0) >= 4 && has(p, "boughtFarm")) {
    p = setFlag(p, "fraudWarned", now)
    p = schedule(p, "bank_fraud", 20 * SECOND, now, { count: p.bux?.cashouts ?? 0 })
  }
  if (!has(p, "vipInvited") && p.bank.balance >= ECONOMY.vipInviteAt) {
    p = setFlag(p, "vipInvited", now)
    p = schedule(p, "farm_vip", 8 * SECOND, now)
  }
  return p
}

function deliverNow(
  p: Profile,
  template: MailTemplateId,
  now: Millis,
  params: MailParams = {},
): Profile {
  return deliver(p, template, params, now)[0]
}

/** Deliver any scheduled mail that is due. */
export function deliverDue(profile: Profile, now: Millis): { profile: Profile; delivered: Mail[] } {
  const due = profile.story.queue.filter((m) => m.deliverAt <= now)
  if (due.length === 0) return { profile, delivered: [] }
  let p: Profile = {
    ...profile,
    story: { ...profile.story, queue: profile.story.queue.filter((m) => m.deliverAt > now) },
  }
  const delivered: Mail[] = []
  for (const m of due) {
    const [next, mail] = deliver(p, m.template, m.params, now)
    p = next
    delivered.push(mail)
    if (m.template === "spam_bux") p = setFlag(p, "buxSpamSent", now)
    if (m.template === "spam_farm") p = setFlag(p, "farmSpamSent", now)
  }
  return { profile: p, delivered }
}
