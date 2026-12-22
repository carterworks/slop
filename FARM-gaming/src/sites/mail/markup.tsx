import { Fragment, type ReactNode } from "react"
import { SimLink } from "../../browser/nav.tsx"

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g

function inline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(LINK)) {
    const start = m.index ?? 0
    if (start > last) out.push(text.slice(last, start))
    out.push(
      <SimLink key={`${keyPrefix}-${i++}`} href={m[2] ?? "#"}>
        {m[1]}
      </SimLink>,
    )
    last = start + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** Mail templates use blank-line paragraphs and [text](url) links; see story/mails.ts. */
export function MailBody({ body, className }: { body: string; className?: string }) {
  const paragraphs = body.split(/\n{2,}/)
  return (
    <div className={className}>
      {paragraphs.map((p, pi) => (
        <p key={pi}>
          {p.split("\n").map((line, li) => (
            <Fragment key={li}>
              {li > 0 ? <br /> : null}
              {inline(line, `${pi}-${li}`)}
            </Fragment>
          ))}
        </p>
      ))}
    </div>
  )
}

export const plainPreview = (body: string) =>
  body.replace(LINK, "$1").replace(/\s+/g, " ").slice(0, 90)
