import "@fontsource/dejavu-sans/400.css"
import { useState } from "react"
import { useDispatch, useWorld } from "../../app/context.tsx"
import type { AdminSetting } from "../../world/types.ts"
import { SimLink } from "../../browser/nav.tsx"
import { bux, cents, formatBux, formatCents, formatNumber } from "../../lib/money.ts"
import { simDate } from "../../lib/simdate.ts"
import styles from "./InternetSite.module.css"

type Toggle = {
  readonly id: string
  /** Toggles backed by a real setting actually change the simulated internet. */
  readonly setting?: AdminSetting
  readonly label: string
  readonly on: string
  readonly off: string
}

const TOGGLES: readonly Toggle[] = [
  {
    id: "popups",
    setting: "noAds",
    label: "Turn off pop-up ads (forever)",
    on: '[ OK ] Closed 4,112,509 pop-up windows. 3 asked "Are you sure?". Answered y.',
    off: "[ OK ] Started punch-the-monkey.service. Pop-up ads restored.",
  },
  {
    id: "brenda",
    setting: "noBrenda",
    label: "Delete Brenda",
    on: "rm: removed 'brenda'. Freed $4,381.22 and 9 GB of exclamation points.",
    off: "brenda: already running (pid 1).",
  },
  {
    id: "comic",
    setting: "comicSans",
    label: "Make every website use Comic Sans",
    on: 'font-family: "Comic Sans MS" applied to 8,168,684,336 pages. bank.omnivore.com: 1 complaint filed.',
    off: "Reverted. 11 graphic designers returned to normal operation.",
  },
  {
    id: "chain",
    setting: "noChainLetters",
    label: "Unsend all chain letters",
    on: "Unsent 2,000,000,000 chain letters. Bad-luck queue drained. 1 aunt idle.",
    off: "Chain letters requeued. WARN: forward to 10 admins within 24h.",
  },
  {
    id: "tubes",
    label: "Flush the tubes",
    on: "fsck /dev/tubes: recovered 1 sock, 6 AOL CDs, the end of the Hamster Dance MIDI.",
    off: "unflush: /dev/tubes: Operation not permitted",
  },
  {
    id: "under-construction",
    label: "Finish every page that is Under Construction",
    on: "Completed 2,331,004 homepages. Skipped 1 (kevin1991: owner opted out).",
    off: "Restored 2,331,004 digging-man GIFs. Construction resumed.",
  },
]

function duration(ms: number) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60_000))
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  const parts = [
    days > 0 ? `${days}d` : null,
    days > 0 || hours > 0 ? `${hours}h` : null,
    `${minutes}m`,
  ]
  return parts.filter((p) => p !== null).join(" ")
}

const pad = (label: string) => `${label}:`.padEnd(24, " ")

function Forbidden() {
  return (
    <div className={styles.forbidden}>
      <h1 className={styles.forbiddenTitle}>Forbidden</h1>
      <p>You are not the administrator of the Internet.</p>
      <p>
        You don't have permission to access / on this server. Additionally, a 401 Password Required
        error was encountered while trying to use an ErrorDocument to handle the request.
      </p>
      <hr />
      <address className={styles.signature}>
        Apache/1.3.37 (Unix) InternetCore/1.0 Server at the.internet Port 443
      </address>
    </div>
  )
}

function AdminToggle({ toggle }: { toggle: Toggle }) {
  const dispatch = useDispatch()
  const saved = useWorld((w) =>
    toggle.setting ? (w.profile?.admin[toggle.setting] ?? false) : null,
  )
  const [state, setState] = useState<"unset" | "on" | "off">("unset")
  const checked = saved ?? state === "on"
  return (
    <li className={styles.toggle}>
      <label className={styles.toggleLabel}>
        <input
          type="checkbox"
          className={styles.checkbox}
          checked={checked}
          onChange={(e) => {
            setState(e.target.checked ? "on" : "off")
            if (toggle.setting)
              dispatch({ type: "setAdmin", setting: toggle.setting, on: e.target.checked })
          }}
        />
        {toggle.label}
      </label>
      {state !== "unset" && (
        <pre className={styles.response}>
          <output>
            {"> "}
            {checked ? toggle.on : toggle.off}
          </output>
        </pre>
      )}
    </li>
  )
}

function Console(props: { wonAt: number }) {
  const user = useWorld((w) => w.profile?.user ?? null)
  const lifetime = useWorld((w) => w.profile?.bux?.lifetime ?? bux(0))
  const gamesPlayed = useWorld((w) => w.profile?.bux?.gamesPlayed ?? 0)
  const botGames = useWorld((w) => w.profile?.bux?.botGamesPlayed ?? 0)
  const cashedOut = useWorld((w) => w.profile?.bux?.cashedOut ?? cents(0))

  const name = user?.username ?? "admin"
  const played = user ? duration(props.wonAt - user.createdAt) : "unknown"
  const handGames = Math.max(0, gamesPlayed - botGames)
  const wonDate = simDate(props.wonAt).toUTCString()

  const stats = [
    `${pad("Administrator")}${name}`,
    `${pad("Promoted")}${wonDate}`,
    `${pad("Time to the top")}${played}`,
    `${pad("Lifetime Bux")}${formatBux(lifetime)}`,
    `${pad("Games played")}${formatNumber(gamesPlayed)}`,
    `${pad("  by hand")}${formatNumber(handGames)}`,
    `${pad("  by bots")}${formatNumber(botGames)}`,
    `${pad("Money earned")}${formatCents(cashedOut)}`,
    `${pad("Previous admin")}(none on record)`,
  ].join("\n")

  return (
    <div className={styles.console}>
      <header className={styles.top}>
        <span>InternetCore Admin Console 1.0</span>
        <span>
          logged in as <b>{name}</b> | <SimLink href="http://start.wayfarer/">Log out</SimLink>
        </span>
      </header>

      <h1 className={styles.headline}>You are now the administrator of the Internet</h1>
      <p className={styles.lede}>
        Password accepted. Every server on Earth has been notified. Please review RFC 1855 before
        changing anything.
      </p>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Server Status</h2>
        <pre className={styles.pre}>{`$ uptime
 up 13,394 days, 4 users, load average: 0.42, 0.42, 0.42

$ whoami
${name}

$ cat /etc/motd
Welcome to the Internet.
Next scheduled tube flush: Sunday 02:00 UTC.
Do not unplug the big one.`}</pre>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Your Record</h2>
        <pre className={styles.pre}>{stats}</pre>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Global Settings</h2>
        <p className={styles.note}>
          Changes propagate to all 1,086,250,903 hosts within one TTL. There is no undo. The
          checkboxes uncheck.
        </p>
        <fieldset className={styles.fieldset}>
          <legend className="visually-hidden">Global Settings</legend>
          <ul className={styles.toggles}>
            {TOGGLES.map((t) => (
              <AdminToggle key={t.id} toggle={t} />
            ))}
          </ul>
        </fieldset>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Credits</h2>
        <pre className={styles.pre}>{`Wayfarer ............................ for going places
Fetch! .............................. Rex (good boy)
Omnivore ............................ the beta that never ended
Omnivore Bank ....................... Member FDIC (pending)
BuxBonanza.biz ...................... Brenda, and 2,000,000 members
b0tfarm.tk .......................... u know who u r
FARMhand ............................ your bots, who did the work
Download More RAM ................... 2,048 MB, all of it free

And you, for reading the spam.

Thanks for playing.`}</pre>
      </section>

      <hr />
      <address className={styles.signature}>
        Apache/1.3.37 (Unix) InternetCore/1.0 Server at the.internet Port 443
      </address>
    </div>
  )
}

export default function InternetSite() {
  const wonAt = useWorld((w) => w.profile?.wonAt ?? null)
  return (
    <div className={styles.page}>{wonAt === null ? <Forbidden /> : <Console wonAt={wonAt} />}</div>
  )
}
