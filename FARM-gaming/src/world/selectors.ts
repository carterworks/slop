import { MAIL_TEMPLATES, type MailTemplateId } from "../story/mails.ts"
import type { AdminSettings, Mail } from "./types.ts"

// By sender, so a new Brenda mail can't slip past "Delete Brenda".
const BRENDA: ReadonlySet<MailTemplateId> = new Set(
  (Object.keys(MAIL_TEMPLATES) as MailTemplateId[]).filter((id) =>
    MAIL_TEMPLATES[id].from.name.startsWith("Brenda"),
  ),
)
const CHAIN_LETTERS: ReadonlySet<MailTemplateId> = new Set(["mom_fwd"])

/** Mail the Internet's administrator has decided no longer exists. */
export const mailVisible = (mail: Mail, admin: AdminSettings | undefined) =>
  !(admin?.noBrenda && BRENDA.has(mail.template)) &&
  !(admin?.noChainLetters && CHAIN_LETTERS.has(mail.template))
