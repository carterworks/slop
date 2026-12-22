import "@fontsource/pt-sans/400.css"
import "@fontsource/pt-sans/700.css"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { useState, type FormEvent, type JSX } from "react"
import { SimLink } from "../../browser/nav.tsx"
import { errorText, useHasAccount, useSession, useSiteMutation } from "../kit.ts"
import { HOST, signInCommand } from "./shared.ts"
import styles from "./OmnivoreConsent.module.css"

export function OmnivoreConsent(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** e.g. "BuxBonanza.biz" */
  siteName: string
  /** e.g. ["Your name and email address", "Your Omnivore Bank account number"] */
  permissions: readonly string[]
  onAllow: () => void
}): JSX.Element {
  const session = useSession()
  return (
    <Dialog open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <DialogBackdrop className={styles.backdrop} />
      <DialogContent className={styles.window}>
        <div className={styles.titleBar}>
          <span className={styles.titleIcon} aria-hidden="true" />
          <span className={styles.titleText}>Omnivore Account - Wayfarer</span>
          <DialogClose className={styles.closeBox} aria-label="Close window">
            <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
              <path d="M1 1 L9 9 M9 1 L1 9" stroke="currentColor" strokeWidth="2" />
            </svg>
          </DialogClose>
        </div>
        <div className={styles.addressBar}>
          <span className={styles.padlock}>
            <span className="visually-hidden">Secure connection</span>
            <svg viewBox="0 0 12 14" width="10" height="12" aria-hidden="true">
              <path d="M3 6 V4 a3 3 0 0 1 6 0 V6" stroke="#7a5a00" strokeWidth="1.6" fill="none" />
              <rect x="1" y="6" width="10" height="7" rx="1" fill="#e6b800" stroke="#7a5a00" />
            </svg>
          </span>
          <span className={styles.url}>https://omnivore.com/oauth/authorize</span>
        </div>
        <div className={styles.page}>
          <div className={styles.brand}>
            <span className={styles.logoWord}>Omnivore</span>
            <span className={styles.beta}>beta</span>
          </div>
          {session ? (
            <ConsentForm
              siteName={props.siteName}
              permissions={props.permissions}
              email={`${session.user.username}@omnivore.com`}
              displayName={session.user.displayName}
              onAllow={() => {
                props.onAllow()
                props.onOpenChange(false)
              }}
            />
          ) : (
            <SignInForm siteName={props.siteName} />
          )}
        </div>
        <div className={styles.statusBar}>Done</div>
      </DialogContent>
    </Dialog>
  )
}

function ConsentForm(props: {
  siteName: string
  permissions: readonly string[]
  email: string
  displayName: string
  onAllow: () => void
}) {
  return (
    <>
      <DialogTitle className={styles.heading}>
        <b>{props.siteName}</b> would like to access:
      </DialogTitle>
      <ul className={styles.permissions}>
        {props.permissions.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <DialogDescription className={styles.fine}>
        You're signed in as {props.displayName} ({props.email}). Click Allow and Omnivore shares
        this with {props.siteName} right away. Sharing is what makes the web social.
      </DialogDescription>
      <div className={styles.buttons}>
        <DialogClose className={styles.deny}>Deny</DialogClose>
        <button type="button" className={styles.allow} onClick={props.onAllow}>
          Allow
        </button>
      </div>
    </>
  )
}

function SignInForm({ siteName }: { siteName: string }) {
  const hasAccount = useHasAccount()
  const signIn = useSiteMutation(HOST, "signIn", signInCommand)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const error = errorText(signIn.error)

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    signIn.mutate({ username, password })
  }

  return (
    <>
      <DialogTitle className={styles.heading}>Sign in with your Omnivore Account</DialogTitle>
      <DialogDescription className={styles.fine}>
        <b>{siteName}</b> uses Omnivore to sign you in. Your password goes to Omnivore, never to{" "}
        {siteName}.
      </DialogDescription>
      {!hasAccount ? (
        <p className={styles.notice}>You don't have an Omnivore Account on this computer yet.</p>
      ) : null}
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        <Field invalid={Boolean(error)}>
          <FieldLabel className={styles.label}>Username</FieldLabel>
          <Input
            className={styles.input}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            value={username}
            onValueChange={setUsername}
          />
        </Field>
        <Field invalid={Boolean(error)}>
          <FieldLabel className={styles.label}>Password</FieldLabel>
          <Input
            className={styles.input}
            name="password"
            type="password"
            autoComplete="current-password"
            enterKeyHint="go"
            value={password}
            onValueChange={setPassword}
          />
          {error ? (
            <FieldError match className={styles.error}>
              {error}
            </FieldError>
          ) : null}
        </Field>
        <div className={styles.buttons}>
          <SimLink className={styles.linkButton} href="http://omnivore.com/signup" newTab>
            Create an account
          </SimLink>
          <button type="submit" className={styles.allow} disabled={signIn.isPending}>
            {signIn.isPending ? "Signing in..." : "Sign in"}
          </button>
        </div>
      </form>
    </>
  )
}
