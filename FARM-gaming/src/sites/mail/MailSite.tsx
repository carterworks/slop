import { simDateFormat } from "../../lib/simdate.ts"
import "@fontsource/pt-sans/400.css"
import "@fontsource/pt-sans/700.css"
import { useEffect, useState, type FormEvent } from "react"
import { Link, Route, Routes, useNavigate, useParams } from "react-router"
import { SimLink } from "../../browser/nav.tsx"
import { renderMail } from "../../story/mails.ts"
import { mailVisible } from "../../world/selectors.ts"
import type { Mail } from "../../world/types.ts"
import { useSession, useSiteMutation, useSiteQuery } from "../kit.ts"
import { MailBody, plainPreview } from "./markup.tsx"
import styles from "./MailSite.module.css"

const HOST = "mail.omnivore.com"

type Folder = Mail["folder"]

const FOLDERS: readonly { id: Folder; label: string }[] = [
  { id: "inbox", label: "Inbox" },
  { id: "spam", label: "Bulk Mail" },
  { id: "trash", label: "Trash" },
]

const timeFormat = simDateFormat("en-US", { hour: "numeric", minute: "2-digit" })
const dateFormat = simDateFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

export default function MailSite() {
  const session = useSession()
  if (!session) return <SignedOut />
  return (
    <div className={styles.site}>
      <Header email={`${session.user.username}@omnivore.com`} />
      <div className={styles.layout}>
        <Sidebar />
        <div className={styles.main}>
          <Routes>
            <Route path="/" element={<MessageList folder="inbox" />} />
            <Route path="/folder/:folder" element={<FolderRoute />} />
            <Route path="/message/:id" element={<MessageView />} />
            <Route path="/compose" element={<Compose />} />
            <Route path="*" element={<MessageList folder="inbox" />} />
          </Routes>
        </div>
      </div>
      <Footer />
    </div>
  )
}

function Header({ email }: { email: string }) {
  return (
    <header className={styles.header}>
      <Link to="/" className={styles.logo} aria-label="OmniMail inbox">
        <span className={styles.logoWord}>OmniMail</span>
        <span className={styles.beta}>beta</span>
      </Link>
      <div className={styles.account}>
        <b>{email}</b>
        <span className={styles.accountLinks}>
          <SimLink href="http://omnivore.com/account">My Account</SimLink>
          {" | "}
          <SimLink href="http://omnivore.com/">Omnivore Home</SimLink>
        </span>
      </div>
    </header>
  )
}

function Sidebar() {
  const counts = useSiteQuery(HOST, "folders", (w) => {
    const mail = (w.profile?.mail ?? []).filter((m) => mailVisible(m, w.profile?.admin))
    return Object.fromEntries(
      FOLDERS.map((f) => [f.id, mail.filter((m) => m.folder === f.id && !m.read).length]),
    ) as Record<Folder, number>
  })
  return (
    <nav className={styles.sidebar} aria-label="Folders">
      <Link to="/compose" className={styles.compose}>
        Compose Mail
      </Link>
      <ul className={styles.folders}>
        {FOLDERS.map((f) => {
          const unread = counts.data?.[f.id] ?? 0
          return (
            <li key={f.id}>
              <Link
                to={f.id === "inbox" ? "/" : `/folder/${f.id}`}
                className={styles.folder}
                data-unread={unread > 0 || undefined}
              >
                {f.label}
                {unread > 0 ? ` (${unread})` : ""}
              </Link>
            </li>
          )
        })}
      </ul>
      <div className={styles.storage}>
        <div className={styles.storageBar}>
          <span style={{ width: "0.4%" }} />
        </div>
        You are using 0.01 MB (0%) of your 2,048 MB. Never delete anything again.
      </div>
    </nav>
  )
}

function FolderRoute() {
  const { folder } = useParams()
  const valid = FOLDERS.find((f) => f.id === folder)
  return <MessageList folder={valid?.id ?? "inbox"} />
}

function MessageList({ folder }: { folder: Folder }) {
  const navigate = useNavigate()
  const list = useSiteQuery(HOST, `list:${folder}`, (w) =>
    (w.profile?.mail ?? []).filter((m) => m.folder === folder && mailVisible(m, w.profile?.admin)),
  )
  const label = FOLDERS.find((f) => f.id === folder)?.label ?? "Inbox"

  return (
    <section>
      <div className={styles.listHead}>
        <h1 className={styles.listTitle}>{label}</h1>
        {list.isFetching ? <span className={styles.loading}>Loading...</span> : null}
      </div>
      {folder === "spam" ? (
        <p className={styles.notice}>
          New! SmartFilter now catches 37% of junk mail automatically, the best rate of any free
          email service.
        </p>
      ) : null}
      {list.data === undefined ? (
        <p className={styles.empty}>Loading your messages...</p>
      ) : list.data.length === 0 ? (
        <p className={styles.empty}>
          {folder === "inbox"
            ? "Your inbox is empty. There's room in here for about a million messages."
            : "Nothing here."}
        </p>
      ) : (
        <table className={styles.list}>
          <caption className="visually-hidden">{label}</caption>
          <thead className="visually-hidden">
            <tr>
              <th scope="col">From</th>
              <th scope="col">Subject</th>
              <th scope="col">Received</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((m) => {
              const r = renderMail(m.template, m.params)
              return (
                <tr
                  key={m.id}
                  className={styles.row}
                  data-unread={!m.read || undefined}
                  onClick={() => navigate(`/message/${m.id}`)}
                >
                  <td className={styles.from}>
                    {m.read ? null : <span className="visually-hidden">Unread, </span>}
                    {r.from.name}
                  </td>
                  <td className={styles.subject}>
                    <Link to={`/message/${m.id}`} onClick={(e) => e.stopPropagation()}>
                      {r.subject}
                    </Link>
                    <span className={styles.snippet}> - {plainPreview(r.body)}</span>
                  </td>
                  <td className={styles.time}>
                    <time dateTime={new Date(m.receivedAt).toISOString()}>
                      {timeFormat.format(m.receivedAt)}
                    </time>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}

function MessageView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const mailId = Number(id)
  const message = useSiteQuery(
    HOST,
    `message:${mailId}`,
    (w) => w.profile?.mail.find((m) => m.id === mailId) ?? null,
  )
  const markRead = useSiteMutation(HOST, "read", (mid: number) => ({ type: "readMail", id: mid }))
  const move = useSiteMutation(HOST, "move", (v: { id: number; folder: Folder }) => ({
    type: "moveMail",
    ...v,
  }))
  const mail = message.data
  const { mutate } = markRead

  useEffect(() => {
    if (mail && !mail.read) mutate(mail.id)
  }, [mail, mutate])

  if (message.data === undefined) return <p className={styles.empty}>Opening message...</p>
  if (!mail) return <p className={styles.empty}>That message has been deleted or never existed.</p>

  const r = renderMail(mail.template, mail.params)
  const back = mail.folder === "inbox" ? "/" : `/folder/${mail.folder}`

  return (
    <article className={styles.message}>
      <div className={styles.messageTools}>
        <Link to={back} className={styles.tool}>
          Back to {FOLDERS.find((f) => f.id === mail.folder)?.label}
        </Link>
        {mail.folder !== "trash" ? (
          <button
            type="button"
            className={styles.tool}
            onClick={() =>
              move.mutate({ id: mail.id, folder: "trash" }, { onSuccess: () => navigate(back) })
            }
          >
            Delete
          </button>
        ) : null}
        {mail.folder === "inbox" ? (
          <button
            type="button"
            className={styles.tool}
            onClick={() =>
              move.mutate({ id: mail.id, folder: "spam" }, { onSuccess: () => navigate("/") })
            }
          >
            Report Spam
          </button>
        ) : (
          <button
            type="button"
            className={styles.tool}
            onClick={() =>
              move.mutate({ id: mail.id, folder: "inbox" }, { onSuccess: () => navigate(back) })
            }
          >
            Move to Inbox
          </button>
        )}
      </div>
      <h1 className={styles.messageSubject}>{r.subject}</h1>
      <dl className={styles.headers}>
        <dt>From:</dt>
        <dd>
          <b>{r.from.name}</b> &lt;{r.from.address}&gt;
        </dd>
        <dt>Date:</dt>
        <dd>
          <time dateTime={new Date(mail.receivedAt).toISOString()}>
            {dateFormat.format(mail.receivedAt)}
          </time>
        </dd>
      </dl>
      <MailBody body={r.body} className={styles.body} />
    </article>
  )
}

function SignedOut() {
  return (
    <div className={styles.site}>
      <header className={styles.header}>
        <span className={styles.logo}>
          <span className={styles.logoWord}>OmniMail</span>
          <span className={styles.beta}>beta</span>
        </span>
      </header>
      <div className={styles.signedOut}>
        <h1>Email that's always hungry for more.</h1>
        <p>
          2,048 MB of free storage, the new SmartFilter for junk mail, and ads matched to every
          message you read. All you need is an Omnivore Account.
        </p>
        <div className={styles.signedOutActions}>
          <SimLink
            className={styles.pill}
            href="http://omnivore.com/login?continue=http%3A%2F%2Fmail.omnivore.com%2F"
          >
            Sign in
          </SimLink>
          <SimLink className={styles.pillAlt} href="http://omnivore.com/signup">
            Create an account
          </SimLink>
        </div>
      </div>
      <Footer />
    </div>
  )
}

function Footer() {
  return (
    <footer className={styles.footer}>
      &copy;2006 Omnivore | <SimLink href="http://omnivore.com/">Omnivore Home</SimLink> |{" "}
      <SimLink href="http://omnivore.com/privacy">Privacy Policy</SimLink> | Program Policies
    </footer>
  )
}

function Compose() {
  const [sent, setSent] = useState<string | null>(null)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const to = String(new FormData(e.currentTarget).get("to") ?? "").trim()
    setSent(to || "nobody in particular")
  }
  if (sent) {
    return (
      <section className={styles.message}>
        <p className={styles.notice}>
          Your message to <b>{sent}</b> has been sent. We'll let you know when they open it.
        </p>
        <Link to="/" className={styles.tool}>
          Back to Inbox
        </Link>
      </section>
    )
  }
  return (
    <form className={styles.composeForm} onSubmit={submit}>
      <h1 className={styles.listTitle}>Compose Mail</h1>
      <label className={styles.field}>
        <span>To:</span>
        <input
          name="to"
          type="email"
          autoComplete="email"
          placeholder="lindasue1957@omnivore.com"
        />
      </label>
      <label className={styles.field}>
        <span>Subject:</span>
        <input name="subject" autoComplete="off" />
      </label>
      <textarea name="body" className={styles.composeBody} rows={10} aria-label="Message" />
      <div className={styles.messageTools}>
        <button type="submit" className={styles.pill}>
          Send
        </button>
        <Link to="/" className={styles.tool}>
          Discard
        </Link>
      </div>
    </form>
  )
}
