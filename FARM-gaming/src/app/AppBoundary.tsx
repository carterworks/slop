import { Component, type ReactNode } from "react"
import { SAVE_KEY } from "../world/store.ts"
import styles from "./AppBoundary.module.css"

/**
 * The last line of defense: a crash anywhere in the app shows what broke, in a
 * Windows XP style error report, instead of a blank page with nothing to
 * screenshot. The save is untouched; Copy my save gets it out for a bug report.
 */
export class AppBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  override componentDidCatch(error: Error) {
    console.error("Wayfarer crashed", error)
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className={styles.desktop}>
        <dialog
          ref={(el) => {
            if (el && !el.open) el.show()
          }}
          className={styles.window}
          aria-labelledby="wayfarer-crash-title"
        >
          <h1 id="wayfarer-crash-title" className={styles.title}>
            Wayfarer has encountered a problem and needs to close
          </h1>
          <div className={styles.body}>
            <p>We are sorry for the inconvenience. Your Omnivore Account and save are safe.</p>
            <pre className={styles.detail}>
              <code>
                {error.name}: {error.message}
                {error.stack ? `\n${error.stack.split("\n").slice(0, 6).join("\n")}` : ""}
              </code>
            </pre>
            <div className={styles.buttons}>
              <button type="button" onClick={() => location.reload()}>
                Restart Wayfarer
              </button>
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard?.writeText(localStorage.getItem(SAVE_KEY) ?? "")
                }
              >
                Copy my save
              </button>
            </div>
          </div>
        </dialog>
      </div>
    )
  }
}
