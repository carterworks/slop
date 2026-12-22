import { defineBlocks, option, type Program } from "../blocks.ts"

type Mail = { readonly name: string; readonly from: string; readonly subject: string }
type Contact = { readonly name: string; readonly address: string }
type View = {
  readonly msLeft: number
  readonly mails: readonly Mail[]
  readonly contacts: readonly Contact[]
}

const SPAMMY = /FREE|WIN|\$|!!!|0/
const SHADY = [".biz", ".info", ".ws", ".cc", ".tk", ".zz"]

const TESTS: Record<string, (mail: Mail, contacts: readonly Contact[]) => boolean> = {
  free: (m) => m.subject.includes("FREE"),
  spammy: (m) => SPAMMY.test(m.subject),
  contact: (m, cs) => cs.some((c) => c.address === m.from),
  impostor: (m, cs) => cs.some((c) => c.name === m.name && c.address !== m.from),
  shady: (m) => SHADY.some((tld) => m.from.endsWith(tld)),
}

export const blocks = defineBlocks<View>({
  conditions: {
    mail: {
      label: "the front email {test}",
      tier: 0,
      picks: "email",
      params: {
        test: [
          option("free", "says FREE"),
          option("spammy", "has a spammy subject", 1),
          option("contact", "is from a contact", 1),
          option("impostor", "has a contact's name but not their address", 2),
          option("shady", "is from a shady domain", 2),
        ],
      },
      test(v, p) {
        const front = v.mails[0]
        const check = TESTS[p["test"] ?? ""]
        return front && check?.(front, v.contacts) ? { target: front } : null
      },
    },
  },
  actions: {
    // The model only ever sorts the front email, so this works after "always" too.
    sort: {
      label: "sort it to {folder}",
      tier: 0,
      params: { folder: [option("inbox", "INBOX"), option("spam", "SPAM")] },
      run: (v, p) => (v.mails.length > 0 ? { act: ["sort", p["folder"]] } : null),
    },
  },
})

const rule = (
  when: string,
  whenParams: Record<string, string>,
  act: string,
  actParams: Record<string, string> = {},
) => ({ when: { block: when, params: whenParams }, do: { block: act, params: actParams } })

/** Only catches spam that says FREE, and sends Mom's free kittens to SPAM. */
export const starterRules: Program = [
  rule("mail", { test: "free" }, "sort", { folder: "spam" }),
  rule("always", {}, "sort", { folder: "inbox" }),
]

export const solutionRules: Program = [
  rule("mail", { test: "contact" }, "sort", { folder: "inbox" }),
  rule("mail", { test: "impostor" }, "sort", { folder: "spam" }),
  rule("mail", { test: "shady" }, "sort", { folder: "spam" }),
  rule("always", {}, "sort", { folder: "inbox" }),
]
