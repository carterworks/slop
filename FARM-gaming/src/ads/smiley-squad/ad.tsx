import { motion, useReducedMotion, type TargetAndTransition } from "motion/react"
import { useId } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

type Face = "grin" | "wink" | "cool" | "tongue" | "love" | "laugh"

const FACES: readonly Face[] = ["grin", "wink", "cool", "tongue", "love", "laugh"]

// Each smiley gets its own dance so the row never moves in lockstep.
const MOVES: readonly TargetAndTransition[] = [
  { rotate: [0, -14, 0, 14, 0], y: 0 },
  { rotate: 0, y: ["0%", "-22%", "0%"] },
  { rotate: [0, 360], y: 0 },
  { rotate: [-8, 8, -8], y: ["0%", "-10%", "0%"] },
  { rotate: 0, y: ["0%", "-26%", "0%", "-12%", "0%"] },
  { rotate: [0, 20, -20, 0], y: 0 },
]

function Heart({ x, y }: { x: number; y: number }) {
  return (
    <path
      d={`M${x} ${y + 3} l-3.4 -3.4 a2 2 0 0 1 3.4 -2.6 a2 2 0 0 1 3.4 2.6 z`}
      fill="#e8003a"
      stroke="#7a0020"
      strokeWidth="0.6"
    />
  )
}

function Eyes({ face }: { face: Face }) {
  switch (face) {
    case "wink":
      return (
        <>
          <ellipse cx="14" cy="16" rx="2.2" ry="3.2" fill="#000" />
          <path d="M23 16.5 Q26 13.5 29 16.5" stroke="#000" strokeWidth="1.8" fill="none" />
        </>
      )
    case "cool":
      return (
        <>
          <path d="M7 13 H33 V15 L31 20 H24 L21.5 15 H18.5 L16 20 H9 L7 15 Z" fill="#111" />
          <path d="M10 15 L13 15" stroke="#888" strokeWidth="1" />
          <path d="M25 15 L28 15" stroke="#888" strokeWidth="1" />
        </>
      )
    case "love":
      return (
        <>
          <Heart x={14} y={16} />
          <Heart x={26} y={16} />
        </>
      )
    case "laugh":
      return (
        <>
          <path d="M10 17 L15 14.5 L10 12" stroke="#000" strokeWidth="1.8" fill="none" />
          <path d="M30 17 L25 14.5 L30 12" stroke="#000" strokeWidth="1.8" fill="none" />
        </>
      )
    default:
      return (
        <>
          <ellipse cx="14" cy="16" rx="2.2" ry="3.2" fill="#000" />
          <ellipse cx="26" cy="16" rx="2.2" ry="3.2" fill="#000" />
        </>
      )
  }
}

function Mouth({ face }: { face: Face }) {
  switch (face) {
    case "tongue":
      return (
        <>
          <path d="M12 24 Q20 30 28 24" stroke="#000" strokeWidth="1.8" fill="none" />
          <path d="M18 26.6 Q18 33 21.5 33 Q25 33 24.5 26.2" fill="#f0507a" stroke="#000" />
        </>
      )
    case "laugh":
      return <path d="M10 22 H30 Q29 33 20 33 Q11 33 10 22 Z" fill="#7a0000" stroke="#000" />
    case "cool":
      return <path d="M14 25 Q22 29 28 23" stroke="#000" strokeWidth="1.8" fill="none" />
    default:
      return (
        <path d="M11 23 Q20 32 29 23 Q20 27 11 23 Z" fill="#fff" stroke="#000" strokeWidth="1.4" />
      )
  }
}

function Smiley({ face, i, still }: { face: Face; i: number; still: boolean }) {
  const move = MOVES[i % MOVES.length] ?? {}
  const fill = useId()
  return (
    <motion.svg
      className={styles.smiley}
      viewBox="0 0 40 40"
      aria-hidden
      animate={still ? {} : move}
      transition={{
        duration: face === "cool" ? 2.4 : 1.1 + (i % 3) * 0.25,
        repeat: Infinity,
        ease: face === "cool" ? "linear" : "easeInOut",
        repeatDelay: face === "cool" ? 1.2 : 0.15,
      }}
    >
      <defs>
        <radialGradient id={fill} cx="0.38" cy="0.32" r="0.75">
          <stop offset="0" stopColor="#fff7a0" />
          <stop offset="0.55" stopColor="#ffd800" />
          <stop offset="1" stopColor="#e09a00" />
        </radialGradient>
      </defs>
      <circle cx="20" cy="20" r="18" fill={`url(#${fill})`} stroke="#8a5a00" strokeWidth="1" />
      <Eyes face={face} />
      <Mouth face={face} />
    </motion.svg>
  )
}

function Sparkle({ still }: { still: boolean }) {
  return (
    <motion.svg
      className={styles.cursor}
      viewBox="0 0 24 24"
      aria-hidden
      animate={still ? {} : { rotate: [0, -12, 0], scale: [1, 1.08, 1] }}
      transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
    >
      <path
        d="M2 2 L2 17 L6 13.5 L9 20 L11.6 18.8 L8.8 12.5 L14 12.5 Z"
        fill="#ff4fc3"
        stroke="#5a0040"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M18 3 L19 6 L22 7 L19 8 L18 11 L17 8 L14 7 L17 6 Z"
        fill="#fff200"
        stroke="#a08000"
        strokeWidth="0.5"
      />
      <path
        d="M20 14 L20.6 15.6 L22.2 16.2 L20.6 16.8 L20 18.4 L19.4 16.8 L17.8 16.2 L19.4 15.6 Z"
        fill="#00e0ff"
      />
    </motion.svg>
  )
}

/** GrinPals: thousands of free animated smileys and cursors, plus a few "bonus" programs. */
function SmileySquad({ format, click }: AdProps) {
  const still = useReducedMotion() ?? false
  const count = format === "banner" ? 4 : FACES.length
  const faces = FACES.slice(0, count)
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.logo}>
        Grin<b>Pals</b>
        <Sparkle still={still} />
      </span>
      <span className={styles.headline}>FREE Animated Smileys for your E-mail &amp; IM!</span>
      <span className={styles.faces}>
        {faces.map((f, i) => (
          <Smiley key={f} face={f} i={i} still={still} />
        ))}
      </span>
      {format === "banner" ? null : (
        <span className={styles.chat}>
          <span className={styles.chatBar}>xXsk8rGrlXx - Instant Message</span>
          <span className={styles.chatLine}>
            <b className={styles.them}>xXsk8rGrlXx:</b> omg where did u get those smileys
          </span>
          <span className={styles.chatLine}>
            <b className={styles.you}>You:</b> GrinPals!! its FREE
            <Smiley face="wink" i={1} still />
          </span>
        </span>
      )}
      {format === "skyscraper" ? (
        <span className={styles.extras}>
          <span>10,000+ smileys</span>
          <span>Sparkly cursors</span>
          <span>Winking e-cards</span>
          <span>100% FREE!!</span>
        </span>
      ) : null}
      <span className={styles.cta}>Download FREE!</span>
    </button>
  )
}

export default defineAd({
  id: "smiley-squad",
  advertiser: "GrinPals Software Inc.",
  href: "http://grinpals.com/download/GrinPalsSetup_withBonusOffers.exe",
  formats: ["banner", "skyscraper", "box"],
  Ad: SmileySquad,
})
