import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const QUESTIONS = [
  "Do you use the Internet?",
  "Is your computer beige?",
  "Are you a robot?",
] as const
const ROBOT = QUESTIONS.length - 1
const VERIFY_TICK_MS = 200
// Long enough to watch the bar stall at 99% for a few seconds before the quiz starts over.
const VERIFY_MS = 7000

type Stage =
  | { readonly kind: "question"; readonly n: number }
  | { readonly kind: "result" }
  | { readonly kind: "robot" }

type Mood = "smug" | "suspicious"

function Brain({ mood, reduce }: { mood: Mood; reduce: boolean }) {
  const suspicious = mood === "suspicious"
  return (
    <motion.svg
      className={styles.brain}
      viewBox="0 -10 60 58"
      aria-hidden
      animate={reduce ? {} : { rotate: [-4, 4, -4], y: ["0%", "-3%", "0%"] }}
      transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
    >
      <path d="M17 -2 L31 -8 L45 -2 L31 4 Z" fill="#111" stroke="#000" strokeWidth="1" />
      <path d="M23 0 V5 Q31 9 39 5 V0 L31 4 Z" fill="#222" />
      <path d="M45 -2 V8" stroke="#ffd200" strokeWidth="1.2" />
      <circle cx="45" cy="9" r="1.6" fill="#ffd200" />
      <path
        d="M12 34 C4 34 2 24 8 20 C4 12 12 5 19 8 C22 2 32 2 35 7 C41 3 50 7 49 14 C56 17 57 27 51 31 C53 38 45 42 40 39 C36 44 26 44 22 40 C17 43 10 40 12 34 Z"
        fill="#f7a8c0"
        stroke="#a3335b"
        strokeWidth="1.6"
      />
      <g stroke="#c9577f" strokeWidth="1.2" fill="none" strokeLinecap="round">
        <path d="M19 11 Q24 14 21 18" />
        <path d="M33 8 Q29 12 32 15" />
        <path d="M43 11 Q39 15 44 19" />
        <path d="M9 25 Q13 23 15 27" />
        <path d="M51 24 Q47 24 47 28" />
        <path d="M15 36 Q18 33 21 36" />
        <path d="M44 36 Q41 34 38 37" />
      </g>
      <ellipse cx="24" cy="24" rx="4" ry="3.2" fill="#fff" stroke="#000" strokeWidth="1" />
      <ellipse cx="37" cy="24" rx="4" ry="3.2" fill="#fff" stroke="#000" strokeWidth="1" />
      <circle cx={suspicious ? 26 : 25} cy="25" r="1.5" fill="#000" />
      <circle cx={suspicious ? 39 : 38} cy="25" r="1.5" fill="#000" />
      {/* Heavy lids: half-closed is smug, nearly shut is suspicious. */}
      <path
        d={
          suspicious
            ? "M19.8 23.8 H28.2 V20.4 H19.8 Z"
            : "M19.8 23.2 Q24 21.6 28.2 23.2 V20.4 H19.8 Z"
        }
        fill="#f7a8c0"
        stroke="#000"
        strokeWidth="1"
      />
      <path
        d={
          suspicious
            ? "M32.8 23.8 H41.2 V20.4 H32.8 Z"
            : "M32.8 23.2 Q37 21.6 41.2 23.2 V20.4 H32.8 Z"
        }
        fill="#f7a8c0"
        stroke="#000"
        strokeWidth="1"
      />
      <path
        d={suspicious ? "M20 17.5 L28 19.5" : "M20 18.5 Q24 17.5 28 18.5"}
        stroke="#5a1730"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d={suspicious ? "M41 17.5 L33 19.5" : "M33 16.5 Q37 13 41 16"}
        stroke="#5a1730"
        strokeWidth="1.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={suspicious ? "M25 33 H35" : "M24 32 Q30 35 36 30.5"}
        stroke="#000"
        strokeWidth="1.5"
        strokeLinecap="round"
        fill="none"
      />
    </motion.svg>
  )
}

function Verify({ reduce }: { reduce: boolean }) {
  const [ticks, setTicks] = useState(0)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setTicks((n) => n + 1), VERIFY_TICK_MS)
    return () => clearInterval(t)
  }, [reduce])
  // Fast at first, then it crawls and parks at 99%. It never says 100.
  const percent = reduce ? 99 : Math.min(99, Math.round(99 * (1 - 0.75 ** (ticks + 1))))
  return (
    <span className={styles.verify}>
      <progress
        className={styles.bar}
        aria-label="Verifying you are human"
        max={100}
        value={percent}
      />
      <span className={styles.pct}>Verifying... {percent}%</span>
    </span>
  )
}

/** The 2005 "30 second IQ test" quiz. Humans are all geniuses; robots wait forever. */
function IqTestQuiz({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [stage, setStage] = useState<Stage>({ kind: "question", n: 0 })
  const robot = stage.kind === "robot"

  useEffect(() => {
    if (!robot) return
    const t = setTimeout(() => setStage({ kind: "question", n: 0 }), VERIFY_MS)
    return () => clearTimeout(t)
  }, [robot])

  const answer = (yes: boolean) => {
    if (stage.kind !== "question") return
    if (stage.n < ROBOT) setStage({ kind: "question", n: stage.n + 1 })
    else setStage(yes ? { kind: "robot" } : { kind: "result" })
  }

  const claim = () => {
    if (stage.kind !== "result") return
    setStage({ kind: "question", n: 0 })
    click()
  }

  const key = stage.kind === "question" ? `q${stage.n}` : stage.kind

  return (
    <div className={styles.ad} data-format={format} data-stage={stage.kind}>
      <p className={styles.headline}>
        Take the 30 second <span className={styles.iq}>IQ TEST!</span>
      </p>
      <div className={styles.brainBox}>
        <Brain mood={robot ? "suspicious" : "smug"} reduce={reduce} />
      </div>
      <motion.div
        key={key}
        className={styles.bubble}
        aria-live="polite"
        initial={reduce ? false : { opacity: 0, x: "-6%" }}
        animate={{ opacity: 1, x: "0%" }}
        transition={{ duration: 0.2, ease: [0.19, 1, 0.22, 1] }}
      >
        {stage.kind === "question" ? (
          <>
            <span className={styles.qnum}>Question {stage.n + 1} of 3</span>
            <span className={styles.question}>
              <b>Q{stage.n + 1}:</b> {QUESTIONS[stage.n]}
            </span>
          </>
        ) : stage.kind === "result" ? (
          <>
            <span className={styles.score}>
              Your IQ is: <b>147!!</b>
            </span>
            <span className={styles.note}>Enter your cell # to see your full results</span>
          </>
        ) : (
          <span className={styles.robotMsg}>
            <b>Robots cannot take the IQ test.</b> Please wait while we verify you...
          </span>
        )}
      </motion.div>
      {/* Keyed so a double-click on the claim button can't land on a reused NO button. */}
      <div key={stage.kind} className={styles.actions}>
        {stage.kind === "question" ? (
          <>
            <button
              type="button"
              className={`${styles.btn} ${styles.yes}`}
              onClick={() => answer(true)}
            >
              YES
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.no}`}
              onClick={() => answer(false)}
            >
              NO
            </button>
          </>
        ) : stage.kind === "result" ? (
          <>
            <span className={styles.phone} aria-hidden>
              (___) ___-____
            </span>
            <button type="button" className={`${styles.btn} ${styles.claim}`} onClick={claim}>
              See my full results
            </button>
          </>
        ) : (
          <Verify reduce={reduce} />
        )}
      </div>
    </div>
  )
}

export default defineAd({
  id: "iq-test-quiz",
  advertiser: "BrainyQuotient Testing Labs",
  href: "http://brainyquotient-iq.com/results.php?score=147",
  formats: ["leaderboard", "box", "popup"],
  Ad: IqTestQuiz,
})
