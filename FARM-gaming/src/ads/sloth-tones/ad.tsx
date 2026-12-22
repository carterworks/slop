import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const SHORTCODE = "75684"
const BEAT = 0.9

function Sloth({ reduce }: { reduce: boolean }) {
  const loop = (duration: number) =>
    reduce ? { duration: 0 } : { duration, repeat: Infinity, ease: "easeInOut" as const }
  return (
    <motion.svg
      className={styles.sloth}
      viewBox="0 0 100 120"
      aria-hidden
      animate={reduce ? {} : { rotate: [-8, 8, -8], y: ["0%", "-3%", "0%"] }}
      transition={loop(BEAT * 2)}
    >
      <motion.g
        style={{ originX: "30px", originY: "58px" }}
        animate={reduce ? {} : { rotate: [0, -50, 0] }}
        transition={loop(BEAT)}
      >
        <path d="M30 58 Q14 44 10 22" stroke="#7a5a3a" strokeWidth="10" strokeLinecap="round" />
        <path d="M6 20 L8 12 M10 19 L12 11 M14 20 L16 13" stroke="#f2e6c8" strokeWidth="2" />
      </motion.g>
      <motion.g
        style={{ originX: "70px", originY: "58px" }}
        animate={reduce ? {} : { rotate: [-50, 0, -50] }}
        transition={loop(BEAT)}
      >
        <path d="M70 58 Q86 44 90 22" stroke="#7a5a3a" strokeWidth="10" strokeLinecap="round" />
        <path d="M86 20 L84 12 M90 19 L88 11 M94 20 L92 13" stroke="#f2e6c8" strokeWidth="2" />
      </motion.g>
      <ellipse cx="50" cy="78" rx="24" ry="30" fill="#8b6b4a" stroke="#3a2614" strokeWidth="1.5" />
      <ellipse cx="50" cy="84" rx="14" ry="18" fill="#b89470" />
      <path d="M38 104 L34 118 M62 104 L66 118" stroke="#7a5a3a" strokeWidth="9" />
      <circle cx="50" cy="36" r="22" fill="#8b6b4a" stroke="#3a2614" strokeWidth="1.5" />
      <ellipse cx="50" cy="40" rx="17" ry="14" fill="#e9d6b0" />
      <rect x="31" y="31" width="16" height="8" rx="3" fill="#111" />
      <rect x="53" y="31" width="16" height="8" rx="3" fill="#111" />
      <path d="M47 34 H53" stroke="#111" strokeWidth="2" />
      <path d="M34 33 L40 33" stroke="#7df9ff" strokeWidth="1.5" />
      <path d="M56 33 L62 33" stroke="#7df9ff" strokeWidth="1.5" />
      <ellipse cx="50" cy="44" rx="3.5" ry="2.5" fill="#3a2614" />
      <path d="M42 49 Q50 56 58 49" stroke="#3a2614" strokeWidth="2" fill="#c0392b" />
      <path d="M30 16 Q50 2 70 16" stroke="#ff2fd0" strokeWidth="3.5" fill="none" />
      <rect x="25" y="16" width="9" height="14" rx="3" fill="#ff2fd0" stroke="#000" />
      <rect x="66" y="16" width="9" height="14" rx="3" fill="#ff2fd0" stroke="#000" />
      <path d="M36 66 L64 66 L60 74 L40 74 Z" fill="#ffd700" stroke="#7a5a00" />
      <circle cx="50" cy="80" r="5" fill="#ffd700" stroke="#7a5a00" />
    </motion.svg>
  )
}

function Equalizer({ reduce }: { reduce: boolean }) {
  return (
    <span className={styles.eq} aria-hidden>
      {[0.6, 0.9, 0.4, 1, 0.7, 0.5, 0.85].map((h, i) => (
        <motion.span
          key={i}
          className={styles.bar}
          initial={{ scaleY: h }}
          animate={reduce ? { scaleY: h } : { scaleY: [h, 0.2, 1, h] }}
          transition={
            reduce ? { duration: 0 } : { duration: BEAT, delay: i * 0.11, repeat: Infinity }
          }
        />
      ))}
    </span>
  )
}

function Phone({ reduce }: { reduce: boolean }) {
  return (
    <span className={styles.phone} aria-hidden>
      <span className={styles.screen}>
        <motion.span
          className={styles.marquee}
          animate={reduce ? {} : { x: ["100%", "-100%"] }}
          transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
        >
          Now playing: HANG LOW (Slow Jam Mix)
        </motion.span>
        <Equalizer reduce={reduce} />
      </span>
      <span className={styles.keys}>
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} />
        ))}
      </span>
    </span>
  )
}

function SlothTones({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.stage}>
        <motion.span
          className={styles.spot}
          aria-hidden
          animate={reduce ? {} : { rotate: [-14, 14, -14] }}
          transition={{ duration: BEAT * 4, repeat: Infinity, ease: "easeInOut" }}
        />
        <Sloth reduce={reduce} />
      </span>
      <span className={styles.copy}>
        <span className={styles.name}>DJ SLOWPOKE</span>
        <span className={styles.song}>
          Get the #1 ringtone in America: <b>&quot;Hang Low&quot;</b>!
        </span>
      </span>
      <Phone reduce={reduce} />
      <span className={styles.hook}>
        Text <b className={styles.keyword}>SLOTH</b> to <b className={styles.code}>{SHORTCODE}</b>
      </span>
      <span className={styles.more}>
        Also: Crazy Frog Horn, Burp Alarm, Ice Cream Truck Polyphonic, Baby Laughing (Remix)
      </span>
      <span className={styles.fine}>
        Subscription service, $9.99/week until you text STOP to a different number. Ask the bill
        payer&apos;s permission. Standard Slowpoke rates apply.
      </span>
    </button>
  )
}

export default defineAd({
  id: "sloth-tones",
  advertiser: "Jamtastic Mobile Content Ltd.",
  href: `http://jamtastic-tones.mobi/sloth.wml?sc=${SHORTCODE}`,
  formats: ["skyscraper", "preroll", "banner"],
  weight: 2,
  Ad: SlothTones,
})
