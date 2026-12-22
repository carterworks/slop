import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useEffect, useState, type ReactNode } from "react"
import { AdSlot } from "../../ads/AdSlot.tsx"
import { useApp, useWorld } from "../../app/context.tsx"
import styles from "./Bux.module.css"

const SECONDS = 5

/**
 * "Your game will begin after this message from our sponsors." The pre-roll
 * is how BuxBonanza pays for your Bux, and it says so. Covers the game until
 * the countdown ends or the player skips once allowed.
 */
export function Preroll({ children }: { children: ReactNode }) {
  const { latencyScale } = useApp()
  const reduce = useReducedMotion()
  const [left, setLeft] = useState(SECONDS)
  // ?fast (tests, screenshots) has no network, so no sponsor break either.
  const [done, setDone] = useState(latencyScale === 0)
  useEffect(() => {
    if (done || left <= 0) return
    const t = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(t)
  }, [left, done])
  const noAds = useWorld((w) => w.profile?.admin.noAds ?? false)
  const finished = done || left <= 0 || noAds
  return (
    <div className={styles.preroll}>
      {children}
      <AnimatePresence>
        {finished ? null : (
          // A non-modal <dialog> over the game only: the rest of the page stays usable.
          <motion.dialog
            ref={(el: HTMLDialogElement | null) => {
              if (el && !el.open) el.show()
            }}
            className={styles.prerollCover}
            aria-label="Message from our sponsors"
            initial={false}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.19, 1, 0.22, 1] }}
          >
            <p className={styles.prerollTop}>
              Your game will begin in <b>{left}</b>... A word from our SPONSORS, who pay for YOUR
              Bux!!!
            </p>
            <div className={styles.prerollAd}>
              <AdSlot format="preroll" />
            </div>
            <button
              type="button"
              className={styles.prerollSkip}
              disabled={left > SECONDS - 3}
              onClick={() => setDone(true)}
            >
              {left > SECONDS - 3 ? `Skip ad in ${left - (SECONDS - 3)}` : "Skip ad >>"}
            </button>
          </motion.dialog>
        )}
      </AnimatePresence>
    </div>
  )
}
