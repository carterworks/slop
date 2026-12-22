import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog"
import type { EmailView } from "@farm/sim"
import { Icon } from "../../components/icons.tsx"
import { dispatch, view } from "../../state/game.ts"
import type { SiteDef, SiteProps } from "../../shell/types.ts"
import { checkUsername, passwordStrength } from "./signup.ts"
import { timeAgo } from "./time.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the site stylesheet; there is no value to bind.
import "./zoomail.css"

type FolderId = "inbox" | "spam" | "sent" | "promotions"

const FOLDERS: readonly { readonly id: FolderId; readonly label: string }[] = [
  { id: "inbox", label: "Inbox" },
  { id: "spam", label: "Spam" },
  { id: "sent", label: "Sent" },
  { id: "promotions", label: "Promotions" },
]

interface MailRoute {
  readonly folder: FolderId
  readonly emailId: string | null
}

function parsePath(path: string): MailRoute {
  const [head, second] = path.split("/")
  const folder = FOLDERS.find((entry) => entry.id === head)
  if (folder === undefined) return { folder: "inbox", emailId: null }
  return { folder: folder.id, emailId: second === undefined || second === "" ? null : second }
}

const FOLDER_TITLE: Record<FolderId, string> = {
  inbox: "Inbox",
  spam: "Spam",
  sent: "Sent",
  promotions: "Promotions",
}

function initial(name: string): string {
  return (name.trim()[0] ?? "?").toUpperCase()
}

export const site: SiteDef = {
  id: "zoomail",
  host: "zoomail.net",
  title: (path) => {
    const route = parsePath(path)
    if (route.emailId !== null) return "ZooMail · message"
    return `ZooMail · ${FOLDER_TITLE[route.folder]}`
  },
  secure: true,
  favicon: () => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.6" y="3.4" width="12.8" height="9.2" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.3" />
      <path d="M2.4 4.8 8 9l5.6-4.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
    </svg>
  ),
  reachable: () => true,
  component: ZooMail,
}

function ZooMail(props: SiteProps) {
  const address = () => view()?.account.email ?? null
  return (
    <main class="site-zoomail">
      <Show when={address()} fallback={<Signup navigate={props.navigate} />}>
        {(email) => <MailApp address={email()} path={props.path} navigate={props.navigate} openTab={props.openTab} />}
      </Show>
    </main>
  )
}

// ---------------------------------------------------------------------------------------
// Sign up
// ---------------------------------------------------------------------------------------

function Signup(props: { navigate: SiteProps["navigate"] }) {
  const [username, setUsername] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [terms, setTerms] = createSignal(false)
  const [touched, setTouched] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const check = () => checkUsername(username())
  const strength = () => passwordStrength(password())
  const ready = () => check().ok && password() !== "" && terms()

  const submit = (event: Event) => {
    event.preventDefault()
    setTouched(true)
    if (!check().ok || password() === "" || !terms()) return
    const result = dispatch({ type: "createEmail", username: username().trim() })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    props.navigate({ site: "zoomail", path: "inbox" })
  }

  return (
    <div class="zm-signup" data-testid="zm-signup">
      <section class="zm-signup-card">
        <header class="zm-brand">
          <span class="zm-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32">
              <rect x="4" y="7" width="24" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2.2" />
              <path
                d="M5.5 10 16 18l10.5-8"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linejoin="round"
              />
            </svg>
          </span>
          <span class="zm-brand-name">ZooMail</span>
        </header>

        <h1 class="zm-signup-title">One inbox. Infinite storage. No exits.</h1>
        <p class="zm-signup-lede">
          ZooMail is the world’s most available email service. Pick an address. We will do the rest, and also read it.
        </p>

        <form class="zm-form" onSubmit={submit} novalidate>
          <div class="zm-field">
            {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Solid 2 JSX exposes the `for` attribute. */}
            <label class="zm-field-label" for="zm-username">
              Choose your address
            </label>
            <div class="zm-input-row" data-invalid={touched() && !check().ok}>
              <input
                id="zm-username"
                class="zm-input"
                type="text"
                inputmode="text"
                autocomplete="username"
                autocapitalize="off"
                spellcheck={false}
                placeholder="yourname"
                value={username()}
                onInput={(event) => {
                  setUsername(event.currentTarget.value)
                  setTouched(true)
                }}
                data-testid="zm-username"
              />
              <span class="zm-input-suffix">@zoomail.net</span>
            </div>
            <p class="zm-field-hint" aria-live="polite">
              <Show
                when={check().ok}
                fallback={touched() ? check().message : "3–20 characters: a–z, 0–9, dots, underscores."}
              >
                That one is available. Probably.
              </Show>
            </p>
          </div>

          <div class="zm-field">
            {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Solid 2 JSX exposes the `for` attribute. */}
            <label class="zm-field-label" for="zm-password">
              Password
            </label>
            <input
              id="zm-password"
              class="zm-input zm-input-solo"
              type="password"
              autocomplete="new-password"
              placeholder="Something you use everywhere"
              value={password()}
              onInput={(event) => setPassword(event.currentTarget.value)}
              data-testid="zm-password"
            />
            <div class="zm-strength" data-level={strength().level} data-testid="zm-strength">
              <span class="zm-strength-bars" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              <span class="zm-strength-label">{strength().label}</span>
            </div>
          </div>

          <label class="zm-terms">
            <input
              type="checkbox"
              checked={terms()}
              onChange={(event) => setTerms(event.currentTarget.checked)}
              data-testid="zm-terms"
            />
            <span>
              I agree to the Terms <span class="zm-terms-aside">(we will read your email)</span>
            </span>
          </label>

          <button class="zm-primary" type="submit" disabled={!ready()} data-testid="zm-create">
            Create my inbox
          </button>

          <Show when={error()}>
            {(message) => (
              <p class="zm-form-error" role="alert" data-testid="zm-signup-error">
                {message()}
              </p>
            )}
          </Show>
        </form>

        <p class="zm-signup-foot">Already have an account? ZooMail has no login. You live here now.</p>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------------------
// Mail app
// ---------------------------------------------------------------------------------------

function MailApp(props: {
  address: string
  path: string
  navigate: SiteProps["navigate"]
  openTab: SiteProps["openTab"]
}) {
  const [composeOpen, setComposeOpen] = createSignal(false)
  const route = createMemo(() => parsePath(props.path))
  const tick = () => view()?.tick ?? 0
  const inbox = () => view()?.inbox ?? []
  const unread = () => view()?.unread ?? 0
  const selected = (): EmailView | null => {
    const id = route().emailId
    if (id === null) return null
    return inbox().find((email) => email.id === id) ?? null
  }

  createEffect(
    () => selected(),
    (email) => {
      if (email !== null && !email.read) dispatch({ type: "readEmail", emailId: email.id })
    },
  )

  const folderCount = (folder: FolderId): number => {
    switch (folder) {
      case "inbox":
        return inbox().length
      default:
        return 0
    }
  }

  const openFolder = (folder: FolderId) => props.navigate({ site: "zoomail", path: folder })

  return (
    <div class="zm-mail" data-open={selected() !== null ? "true" : "false"} data-testid="zm-mail">
      <aside class="zm-side">
        <div class="zm-side-head">
          <span class="zm-brand-mark zm-brand-mark-small" aria-hidden="true">
            <svg viewBox="0 0 32 32">
              <rect x="4" y="7" width="24" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2.2" />
              <path
                d="M5.5 10 16 18l10.5-8"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linejoin="round"
              />
            </svg>
          </span>
          <span class="zm-side-brand">ZooMail</span>
        </div>

        <button class="zm-compose" onClick={() => setComposeOpen(true)} data-testid="zm-compose">
          <Icon name="plus" size={16} />
          Compose
        </button>

        <nav class="zm-folders" aria-label="Folders" data-testid="zm-folders">
          <For each={FOLDERS} keyed={(folder) => folder.id}>
            {(folder) => {
              const active = () => route().folder === folder().id
              const count = () => folderCount(folder().id)
              return (
                <button
                  class="zm-folder"
                  data-active={active()}
                  aria-current={active() ? "page" : undefined}
                  onClick={() => openFolder(folder().id)}
                  data-testid={`zm-folder-${folder().id}`}
                >
                  <span class="zm-folder-name">{folder().label}</span>
                  <Show
                    when={folder().id === "inbox" && unread() > 0}
                    fallback={<span class="zm-badge zm-badge-plain">{count()}</span>}
                  >
                    <span class="zm-badge">{unread()}</span>
                  </Show>
                </button>
              )
            }}
          </For>
        </nav>

        <div class="zm-side-foot">
          <span class="zm-account">{props.address}</span>
          <span class="zm-account-note">Storage: unlimited. Privacy: negotiable.</span>
        </div>
      </aside>

      <div class="zm-main">
        <section class="zm-list" aria-label={FOLDER_TITLE[route().folder]}>
          <header class="zm-list-head">
            <h2>{FOLDER_TITLE[route().folder]}</h2>
            <span class="zm-list-meta">
              <Show
                when={route().folder === "inbox" && unread() > 0}
                fallback={`${folderCount(route().folder)} messages`}
              >
                {unread()} unread
              </Show>
            </span>
          </header>

          <Show when={folderCount(route().folder) > 0} fallback={<FolderEmpty folder={route().folder} />}>
            <ul class="zm-rows" data-testid="zm-list">
              <For each={inbox()} keyed={(email) => email.id}>
                {(email) => (
                  <li>
                    <button
                      class="zm-row"
                      data-unread={!email().read}
                      data-current={email().id === route().emailId}
                      onClick={() => props.navigate({ site: "zoomail", path: `inbox/${email().id}` })}
                      data-testid="zm-message-row"
                      data-email={email().id}
                    >
                      <span class="zm-avatar" aria-hidden="true">
                        {initial(email().from)}
                      </span>
                      <span class="zm-row-body">
                        <span class="zm-row-top">
                          <span class="zm-from">{email().from}</span>
                          <span class="zm-row-time">{timeAgo(email().receivedTick, tick())}</span>
                        </span>
                        <span class="zm-subject">{email().subject}</span>
                        <span class="zm-preview">{email().preview}</span>
                      </span>
                      <Show when={!email().read}>
                        <span class="zm-unread-dot" aria-label="Unread" />
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>

        <article class="zm-detail" data-testid="zm-message">
          <Show when={selected()} fallback={<DetailEmpty />}>
            {(email) => (
              <>
                <div class="zm-detail-bar">
                  <button
                    class="zm-back"
                    onClick={() => openFolder("inbox")}
                    aria-label="Back to inbox"
                    data-testid="zm-back"
                  >
                    <Icon name="back" size={15} /> Inbox
                  </button>
                </div>

                <Show when={email().spam}>
                  <div class="zm-spam-banner" data-testid="zm-spam-banner" role="note">
                    <span class="zm-spam-mark" aria-hidden="true">
                      <Icon name="alert" size={14} />
                    </span>
                    This message looks like spam. ZooMail delivered it anyway.
                  </div>
                </Show>

                <h1 class="zm-subject-line" data-testid="zm-message-subject">
                  {email().subject}
                </h1>

                <div class="zm-sender">
                  <span class="zm-avatar zm-avatar-large" aria-hidden="true">
                    {initial(email().from)}
                  </span>
                  <div class="zm-sender-copy">
                    <span class="zm-sender-name">{email().from}</span>
                    <span class="zm-sender-address">{email().fromAddress}</span>
                  </div>
                  <span class="zm-row-time">{timeAgo(email().receivedTick, tick())}</span>
                </div>

                <div class="zm-body">
                  <For each={email().body.split("\n\n")}>{(paragraph) => <p>{paragraph}</p>}</For>
                </div>

                <Show when={email().links.length > 0}>
                  <div class="zm-links">
                    <For each={email().links} keyed={(link) => `${link.target}:${link.path ?? ""}:${link.label}`}>
                      {(link) => (
                        <button
                          class="zm-link"
                          onClick={() => props.openTab({ site: link().target, path: link().path })}
                          data-testid="zm-link"
                          data-target={link().target}
                        >
                          {link().label}
                          <Icon name="forward" size={13} />
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </>
            )}
          </Show>
        </article>
      </div>

      <AlertDialog open={composeOpen()} onOpenChange={setComposeOpen}>
        <AlertDialogBackdrop class="zm-dialog-backdrop" />
        <AlertDialogContent class="zm-dialog" data-testid="zm-compose-dialog">
          <AlertDialogTitle>New message</AlertDialogTitle>
          <AlertDialogDescription>
            Sending mail is a ZooMail Premium feature. $4.99/month, billed monthly, forever.
          </AlertDialogDescription>
          <div class="zm-dialog-actions">
            <button
              class="zm-primary"
              type="button"
              data-testid="zm-compose-upgrade"
              title="Payment processor unavailable."
            >
              Upgrade for $4.99/mo
            </button>
            <AlertDialogClose class="zm-ghost">Never mind</AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function FolderEmpty(props: { folder: FolderId }) {
  const copy: Record<FolderId, { readonly title: string; readonly body: string }> = {
    inbox: { title: "No mail yet.", body: "This is the last time you will be able to say that." },
    spam: { title: "No spam.", body: "Everything gets through the filter. That is the filter." },
    sent: { title: "Nothing sent.", body: "You have never written back. Wise." },
    promotions: { title: "No promotions.", body: "All promotions are delivered to your inbox instead." },
  }
  const entry = copy[props.folder]
  return (
    <div class="zm-empty" data-testid="zm-empty">
      <span class="zm-empty-mark" aria-hidden="true">
        <Icon name="mail" size={22} />
      </span>
      <p class="zm-empty-title">{entry.title}</p>
      <p class="zm-empty-body">{entry.body}</p>
    </div>
  )
}

function DetailEmpty() {
  return (
    <div class="zm-detail-empty">
      <span class="zm-detail-empty-mark" aria-hidden="true">
        <svg viewBox="0 0 48 48">
          <rect x="7" y="12" width="34" height="24" rx="6" fill="none" stroke="currentColor" stroke-width="2" />
          <path d="M8.5 15 24 26l15.5-11" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
        </svg>
      </span>
      <p>Select a message.</p>
      <span>It will be read here, and also by us.</span>
    </div>
  )
}
