import { expect, it } from "vitest"
import { MAIL_TEMPLATES, type MailTemplateId } from "../story/mails.ts"
import { mailVisible } from "./selectors.ts"
import type { AdminSettings, Mail } from "./types.ts"

const mail = (template: MailTemplateId) => ({ template }) as Mail
const admin = (s: Partial<AdminSettings>) => s as AdminSettings

it("Delete Brenda hides every mail Brenda sends, and nothing else", () => {
  const ids = Object.keys(MAIL_TEMPLATES) as MailTemplateId[]
  const fromBrenda = ids.filter((id) => MAIL_TEMPLATES[id].from.name.startsWith("Brenda"))
  expect(fromBrenda.length).toBeGreaterThan(1)
  for (const id of ids)
    expect([id, mailVisible(mail(id), admin({ noBrenda: true }))]).toEqual([
      id,
      !fromBrenda.includes(id),
    ])
})
