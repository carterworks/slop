import { useMemo, useState } from "react"
import { Link } from "react-router"
import { int, next, seedFrom, type Seed } from "../../lib/rng.ts"
import { errorText, useSiteMutation } from "../kit.ts"
import { HOST, useMembership } from "./useMember.ts"
import styles from "./Bux.module.css"

type Tile = "gopher" | "cat" | "server" | "toaster"

function makeGrid(seed: Seed): Tile[] {
  let s = seed
  const tiles: Tile[] = []
  for (let i = 0; i < 9; i++) {
    const [roll, s2] = next(s)
    s = s2
    tiles.push(roll < 0.4 ? "gopher" : roll < 0.6 ? "cat" : roll < 0.8 ? "server" : "toaster")
  }
  if (!tiles.includes("gopher")) {
    const [i] = int(s, 0, 9)
    tiles[i] = "gopher"
  }
  return tiles
}

function TileArt({ kind }: { kind: Tile }) {
  switch (kind) {
    case "gopher":
      return (
        <svg viewBox="0 0 40 40" aria-hidden>
          <rect width="40" height="40" fill="#9b7a4c" />
          <ellipse cx="20" cy="26" rx="12" ry="12" fill="#8a5a2b" />
          <circle cx="15" cy="21" r="2.5" fill="#000" />
          <circle cx="25" cy="21" r="2.5" fill="#000" />
          <rect x="17" y="27" width="6" height="5" fill="#fff" stroke="#000" strokeWidth="0.6" />
          <circle cx="9" cy="14" r="3.5" fill="#8a5a2b" />
          <circle cx="31" cy="14" r="3.5" fill="#8a5a2b" />
        </svg>
      )
    case "cat":
      return (
        <svg viewBox="0 0 40 40" aria-hidden>
          <rect width="40" height="40" fill="#cfd8dc" />
          <path d="M8 14 L12 4 L17 12 H23 L28 4 L32 14 V28 Q20 38 8 28 Z" fill="#f29c38" />
          <circle cx="15" cy="20" r="2" fill="#000" />
          <circle cx="25" cy="20" r="2" fill="#000" />
          <path d="M18 25 H22 L20 27 Z" fill="#e5577a" />
        </svg>
      )
    case "server":
      return (
        <svg viewBox="0 0 40 40" aria-hidden>
          <rect width="40" height="40" fill="#e8e8e8" />
          <rect x="8" y="6" width="24" height="28" fill="#3b3f46" />
          {[10, 17, 24].map((y) => (
            <g key={y}>
              <rect x="10" y={y} width="20" height="5" fill="#555b66" />
              <circle cx="27" cy={y + 2.5} r="1.2" fill="#3f3" />
            </g>
          ))}
        </svg>
      )
    case "toaster":
      return (
        <svg viewBox="0 0 40 40" aria-hidden>
          <rect width="40" height="40" fill="#fff4d6" />
          <rect x="7" y="16" width="26" height="16" rx="4" fill="#b9c0c8" stroke="#6b7280" />
          <rect x="12" y="10" width="6" height="8" fill="#d9a35b" />
          <rect x="22" y="10" width="6" height="8" fill="#d9a35b" />
        </svg>
      )
  }
}

export function VerifyPage() {
  const member = useMembership()
  const [seed, setSeed] = useState(() => seedFrom(Date.now()))
  const grid = useMemo(() => makeGrid(seed), [seed])
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set())
  const [wrong, setWrong] = useState(false)
  const solve = useSiteMutation(HOST, "verify", () => ({ type: "solveCaptcha" }))

  if (member.data === undefined) return <p className={styles.loading}>Loading security check...</p>
  if (member.data?.captcha.status !== "required") {
    return (
      <section className={styles.verify}>
        <h1 className={styles.sectionTitle}>You're verified!</h1>
        <p>
          Thanks for proving you're a human. We knew you were. (We weren't sure.){" "}
          <Link to="/games">Back to the Game Zone</Link>
        </p>
        {solve.isSuccess ? (
          <p className={styles.small}>Any bots you may or may not have are now earning again.</p>
        ) : null}
      </section>
    )
  }

  const toggle = (i: number) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })

  const check = () => {
    const correct = grid.every((t, i) => (t === "gopher") === picked.has(i))
    if (correct) {
      setWrong(false)
      solve.mutate()
    } else {
      setWrong(true)
      setPicked(new Set())
      setSeed(seedFrom(seed + 1))
    }
  }

  return (
    <section className={styles.verify}>
      <h1 className={styles.sectionTitle}>Are you a human?</h1>
      <p>
        Our systems noticed some very robot-like activity on your account. To keep earning Bux,
        please complete this quick security check.
      </p>
      <fieldset className={styles.captchaBox}>
        <legend className={styles.captchaHead}>
          Select all squares with <b>GOPHERS</b>
        </legend>
        <div className={styles.captchaGrid}>
          {grid.map((t, i) => (
            <button
              key={i}
              type="button"
              className={styles.captchaTile}
              aria-pressed={picked.has(i)}
              aria-label={`Square ${i + 1}: ${t}`}
              onClick={() => toggle(i)}
            >
              <TileArt kind={t} />
            </button>
          ))}
        </div>
        <div className={styles.captchaFoot}>
          {wrong ? <span className={styles.error}>Please try again.</span> : <span />}
          <button
            type="button"
            className={styles.bigButton}
            onClick={check}
            disabled={solve.isPending}
          >
            {solve.isPending ? "Verifying..." : "VERIFY"}
          </button>
        </div>
      </fieldset>
      {solve.error ? <p className={styles.error}>{errorText(solve.error)}</p> : null}
    </section>
  )
}
