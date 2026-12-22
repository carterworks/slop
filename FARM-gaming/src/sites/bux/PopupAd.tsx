import { motion, useReducedMotion } from "motion/react"
import { useEffect, useId, useState, type ReactNode } from "react"
import { AdSlot } from "../../ads/AdSlot.tsx"
import { useWorld } from "../../app/context.tsx"
import { useWindowDrag } from "../../browser/drag.ts"
import styles from "./Bux.module.css"

const FIRST_AFTER_MS = 25_000
const EVERY_MS = 90_000
const CHECK_MS = 500

// Every tab stays mounted, so a game playing in a hidden tab doesn't count.
const gameOnScreen = () =>
  [...document.querySelectorAll("[data-playing]")].some((el) => el.checkVisibility())

/**
 * A pop-up window that "got past" Wayfarer's blocker. Opens inside the page
 * (it's a fake window), never during a game, and closes with its X.
 */
export function PopupAd() {
  const noAds = useWorld((w) => w.profile?.admin.noAds ?? false)
  const [open, setOpen] = useState(false)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    if (open || noAds) return
    const t = setTimeout(
      () => {
        // A pop-up over a running minigame would cost the player points; wait for the next window.
        if (gameOnScreen()) setNonce((n) => n + 1)
        else setOpen(true)
      },
      nonce === 0 ? FIRST_AFTER_MS : EVERY_MS,
    )
    return () => clearTimeout(t)
  }, [open, nonce, noAds])

  // The same goes for a game started while the pop-up is already up.
  useEffect(() => {
    if (!open) return
    const t = setInterval(() => {
      if (!gameOnScreen()) return
      setOpen(false)
      setNonce((n) => n + 1)
    }, CHECK_MS)
    return () => clearInterval(t)
  }, [open])

  if (!open || noAds) return null
  return (
    <PopupWindow
      key={nonce}
      onClose={() => {
        setOpen(false)
        setNonce((n) => n + 1)
      }}
    >
      <AdSlot format="popup" />
    </PopupWindow>
  )
}

/**
 * A non-modal `<dialog>`: like a real pop-up window, the page under it stays
 * usable. `show()` rather than a top-layer popover keeps it under the
 * browser's own dialogs and the FARMhand panel. Drag it by its title bar, or
 * focus the window icon and use the arrow keys.
 */
export function PopupWindow(props: { onClose: () => void; children: ReactNode }) {
  const reduce = useReducedMotion()
  const titleId = useId()
  const drag = useWindowDrag<HTMLDialogElement>()
  return (
    <motion.dialog
      ref={(el: HTMLDialogElement | null) => {
        drag.ref(el)
        if (el && !el.open) {
          // show() focuses the dialog; an ad shouldn't steal the keyboard from whatever the player is typing in.
          const typing = document.activeElement
          el.show()
          if (typing instanceof HTMLElement && typing !== document.body) typing.focus()
        }
      }}
      className={styles.popup}
      style={drag.style ?? {}}
      aria-labelledby={titleId}
      onClose={props.onClose}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.18, ease: [0.19, 1, 0.22, 1] }}
    >
      <header className={styles.popupBar} {...drag.barProps}>
        <button
          type="button"
          className={styles.popupIcon}
          aria-label="Move pop-up. Use arrow keys to move."
          {...drag.handleProps}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke="#1d4fa0" />
            <rect x="1.5" y="1.5" width="13" height="3.5" fill="#3a7bd5" />
            <path d="M4 8h8M4 10.5h6" stroke="#1d4fa0" />
          </svg>
        </button>
        <h2 id={titleId} className={styles.popupTitle}>
          Special Offer!!! - Wayfarer
        </h2>
        <form method="dialog">
          <button className={styles.popupClose} aria-label="Close pop-up">
            x
          </button>
        </form>
      </header>
      {props.children}
    </motion.dialog>
  )
}
