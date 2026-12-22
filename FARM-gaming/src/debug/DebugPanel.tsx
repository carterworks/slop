import { Result } from "effect"
import { useState } from "react"
import { useApp, useWorld } from "../app/context.tsx"
import { formatBux, formatCents } from "../lib/money.ts"
import { disableDebug } from "./flag.ts"
import {
  addBux,
  addCash,
  deliverMailNow,
  exportSave,
  forceCaptcha,
  importSave,
  loadScenario,
  skipTime,
  type DebugResult,
} from "./actions.ts"
import { SCENARIOS } from "./scenarios.ts"
import styles from "./DebugPanel.module.css"

/**
 * Out-of-fiction tools for jumping the game into a state to check it. Not part
 * of the 2006 sim, so it looks like a plain dev tool. See src/debug/AGENTS.md.
 */
export default function DebugPanel() {
  const { store } = useApp()
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [paste, setPaste] = useState("")
  const summary = useWorld((w) => {
    const p = w.profile
    if (!p) return "no account"
    const parts = [
      `@${p.user.username}`,
      `bank ${formatCents(p.bank.balance)}`,
      p.bux ? `${formatBux(p.bux.balance)}` : "not a member",
      p.farm ? `FARMhand ${p.farm.installed ? "installed" : "bought"}` : "",
      p.bux?.captcha.status === "required" ? "CAPTCHA" : "",
      p.wonAt ? "WON" : "",
      `${p.story.queue.length} mail queued`,
    ]
    return parts.filter(Boolean).join(", ")
  })

  const act = (f: () => DebugResult) => {
    const r = f()
    setMessage(Result.isSuccess(r) ? { ok: true, text: r.success } : { ok: false, text: r.failure })
  }

  if (!open) {
    return (
      <button
        type="button"
        className={styles.toggle}
        onClick={() => setOpen(true)}
        aria-label="Open debug panel"
      >
        DBG
      </button>
    )
  }

  return (
    <section className={styles.panel} aria-label="Debug panel">
      <header className={styles.head}>
        <h2 className={styles.title}>Debug</h2>
        <button type="button" className={styles.close} onClick={() => setOpen(false)}>
          Close
        </button>
      </header>
      <p className={styles.summary}>{summary}</p>
      {message ? (
        <p className={styles.message} data-ok={message.ok}>
          <output>{message.text}</output>
        </p>
      ) : null}

      <h3 className={styles.heading}>Jump to</h3>
      <div className={styles.scenarios}>
        {SCENARIOS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={styles.scenario}
            title={s.description}
            onClick={() => act(() => loadScenario(store, s.id, store.now()))}
          >
            <b>{s.label}</b>
            <span>{s.description}</span>
          </button>
        ))}
      </div>

      <h3 className={styles.heading}>Current save</h3>
      <div className={styles.actions}>
        <button type="button" onClick={() => act(() => addBux(store, 1000))}>
          +1,000 Bux
        </button>
        <button type="button" onClick={() => act(() => addCash(store, 100))}>
          +$100 bank
        </button>
        <button type="button" onClick={() => act(() => addCash(store, 2000))}>
          +$2,000 bank
        </button>
        <button type="button" onClick={() => act(() => forceCaptcha(store))}>
          Force CAPTCHA
        </button>
        <button type="button" onClick={() => act(() => deliverMailNow(store))}>
          Deliver mail now
        </button>
        <button type="button" onClick={() => act(() => skipTime(store, 60 * 60_000))}>
          Skip 1 hour
        </button>
        <button
          type="button"
          onClick={() =>
            act(() => {
              void navigator.clipboard?.writeText(exportSave(store))
              setPaste(exportSave(store))
              return Result.succeed("Save copied (also in the box below)")
            })
          }
        >
          Copy save
        </button>
        <button
          type="button"
          className={styles.danger}
          onClick={() => {
            if (confirm("Wipe the save and start over?")) {
              store.reset()
              setMessage({ ok: true, text: "Reset" })
            }
          }}
        >
          Reset
        </button>
      </div>

      <label className={styles.heading} htmlFor="debug-save">
        Save JSON
      </label>
      <textarea
        id="debug-save"
        className={styles.paste}
        value={paste}
        onChange={(e) => setPaste(e.target.value)}
        placeholder="Paste a save here, then Load"
        spellCheck={false}
      />
      <div className={styles.actions}>
        <button type="button" onClick={() => act(() => importSave(store, paste))}>
          Load pasted save
        </button>
        <button
          type="button"
          onClick={() => {
            disableDebug()
            location.reload()
          }}
        >
          Turn off debug
        </button>
      </div>
    </section>
  )
}
