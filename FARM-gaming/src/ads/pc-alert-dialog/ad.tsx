import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

// Error windows that "already opened" behind the real one, like a desktop after one bad click.
const CASCADE = 3

function ShieldIcon({ blink }: { blink: boolean }) {
  return (
    <motion.svg
      className={styles.icon}
      viewBox="0 0 32 32"
      aria-hidden
      animate={blink ? { opacity: [1, 0.3, 1] } : {}}
      transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
    >
      <path
        d="M16 1.5 L28.5 6 V15 C28.5 23 22.5 28.5 16 30.5 C9.5 28.5 3.5 23 3.5 15 V6 Z"
        fill="#ffd200"
        stroke="#7a5a00"
        strokeWidth="1.2"
      />
      <circle cx="16" cy="16" r="8.5" fill="#e00000" stroke="#900" strokeWidth="1" />
      <path d="M12.2 12.2 L19.8 19.8 M19.8 12.2 L12.2 19.8" stroke="#fff" strokeWidth="2.6" />
    </motion.svg>
  )
}

function Cursor({ still }: { still: boolean }) {
  return (
    <motion.svg
      className={styles.cursor}
      viewBox="0 0 12 19"
      aria-hidden
      animate={
        still ? {} : { x: ["0em", "0.7em", "-0.4em", "0em"], y: ["0em", "-0.3em", "0.4em", "0em"] }
      }
      transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
    >
      <path
        d="M1 1 V15.5 L4.6 12 L7 17.8 L9.4 16.8 L7 11.2 H12 Z"
        fill="#fff"
        stroke="#000"
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </motion.svg>
  )
}

function Dialog(props: { banner: boolean; viruses: number; front: boolean; reduce: boolean }) {
  const { banner, viruses, front, reduce } = props
  const tab = front ? undefined : -1
  return (
    <div className={styles.dialog} aria-hidden={front ? undefined : true}>
      <div className={styles.title}>
        <span className={styles.titleText}>DefendaByte AntiVirus 2006 - Security Alert</span>
        <button type="button" className={styles.x} tabIndex={tab} aria-label="Close">
          x
        </button>
      </div>
      <div className={styles.main}>
        <ShieldIcon blink={front && !reduce} />
        <div className={styles.msg}>
          <b>WARNING: Your computer may be infected!</b>
          {banner ? (
            <span>{viruses} viruses detected. Click OK to remove them NOW.</span>
          ) : (
            <span>
              DefendaByte has detected <b className={styles.count}>{viruses} viruses</b>, 12 trojans
              and a worm on your system. Your files, photos and e-mail are at risk! Click OK to
              begin FREE removal.
            </span>
          )}
        </div>
        <div className={styles.buttons}>
          <span className={styles.okWrap}>
            <button type="button" className={`${styles.btn} ${styles.ok}`} tabIndex={tab}>
              OK
            </button>
            {front ? <Cursor still={reduce} /> : null}
          </span>
          <button type="button" className={styles.btn} tabIndex={tab}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

/** The fake system error that every button on it (OK, Cancel, the X) clicks through. */
function PcAlertDialog({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [viruses, setViruses] = useState(37)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setViruses((v) => (v >= 99 ? 37 : v + 1)), 1400)
    return () => clearInterval(t)
  }, [reduce])
  const banner = format === "banner"
  const windows = banner ? 1 : CASCADE + 1
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the whole creative clicks through like a real banner; the buttons inside are the keyboard path, and their clicks bubble here
    <div className={styles.ad} data-format={format} onClick={click}>
      {Array.from({ length: windows }, (_, i) => (
        <motion.div
          key={i}
          className={styles.window}
          style={banner ? {} : { left: `${3 + i * 4}%`, top: `${3 + i * 5}%` }}
          initial={reduce || banner ? false : { opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: i * 0.45, duration: 0.12 }}
        >
          <Dialog banner={banner} viruses={viruses} front={i === windows - 1} reduce={reduce} />
        </motion.div>
      ))}
    </div>
  )
}

export default defineAd({
  id: "pc-alert-dialog",
  advertiser: "DefendaByte Security Labs",
  href: "http://defendabyte-av.com/scan_now.php?infected=yes",
  formats: ["banner", "box", "popup"],
  Ad: PcAlertDialog,
})
