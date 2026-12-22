import { Component, type ReactNode } from "react"
import styles from "./Browser.module.css"

/**
 * A crashing extension takes down its own panel, not the whole browser: the
 * player keeps their tabs and can close the panel or try again.
 */
export class ExtensionBoundary extends Component<
  { name: string; onClose: () => void; children: ReactNode },
  { error: Error | null }
> {
  override state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  override componentDidCatch(error: Error) {
    console.error(`${this.props.name} crashed`, error)
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <aside className={styles.extensionCrash} role="alert" aria-label={this.props.name}>
        <p>
          <b>{this.props.name} has stopped working.</b> Wayfarer disabled it to keep your pages
          safe.
        </p>
        <p className={styles.extensionCrashDetail}>{error.message}</p>
        <div className={styles.extensionCrashButtons}>
          <button type="button" onClick={() => this.setState({ error: null })}>
            Restart extension
          </button>
          <button type="button" onClick={this.props.onClose}>
            Close
          </button>
        </div>
      </aside>
    )
  }
}
