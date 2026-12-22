import { motion, useReducedMotion } from "motion/react"
import { useState } from "react"
import { Link, useParams } from "react-router"
import { GameStage } from "../../games/GameStage.tsx"
import { gameById, isGameId, payoutFor, type GameId } from "../../games/registry.ts"
import { bux, formatBux, formatNumber, type Bux } from "../../lib/money.ts"
import { AdSlot } from "../../ads/AdSlot.tsx"
import { Preroll } from "./Preroll.tsx"
import { errorText, useSiteMutation } from "../kit.ts"
import { JoinBox } from "./BuxFrame.tsx"
import { HOST, useMembership } from "./useMember.ts"
import styles from "./Bux.module.css"

type LastRound =
  | { readonly kind: "none" }
  | { readonly kind: "guest"; readonly score: number }
  | { readonly kind: "paid"; readonly score: number; readonly bux: Bux }
  | { readonly kind: "failed"; readonly score: number; readonly message: string }

export function PlayPage() {
  const { game } = useParams()
  if (!isGameId(game)) {
    return (
      <p>
        That game doesn't exist (yet!!!). <Link to="/games">Back to the Game Zone</Link>
      </p>
    )
  }
  return <Play key={game} game={game} />
}

function Play({ game }: { game: GameId }) {
  const reduce = useReducedMotion()
  const info = gameById(game)
  const member = useMembership()
  const [last, setLast] = useState<LastRound>({ kind: "none" })
  const record = useSiteMutation(HOST, "score", (score: number) => ({
    type: "recordGame",
    game,
    score,
    by: "human",
  }))

  const finish = (score: number) => {
    if (!member.data) {
      setLast({ kind: "guest", score })
      return
    }
    record.mutate(score, {
      onSuccess: (earned) => setLast({ kind: "paid", score, bux: earned }),
      onError: (e) => setLast({ kind: "failed", score, message: errorText(e) ?? "Error" }),
    })
  }

  return (
    <div className={styles.withRail}>
      <div className={styles.playColumn}>
        <nav aria-label="Breadcrumb">
          <p className={styles.crumbs}>
            <Link to="/games">Game Zone</Link> &gt; <span aria-current="page">{info.title}</span>
          </p>
        </nav>
        <h1 className={styles.sectionTitle}>{info.title}</h1>
        <div className={styles.gameFrame}>
          <Preroll>
            <GameStage game={game} onFinish={finish} />
          </Preroll>
        </div>
        <div className={styles.underGame}>
          <AdSlot format="banner" />
        </div>
        <div className={styles.result} aria-live="polite">
          {last.kind === "paid" ? (
            <motion.p
              key={last.score}
              className={styles.resultPaid}
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ type: "spring", duration: 0.4, bounce: 0.35 }}
            >
              You scored {formatNumber(last.score)} and earned <b>{formatBux(last.bux)}</b>!!!
              {record.isPending ? " Saving..." : ""}
            </motion.p>
          ) : last.kind === "guest" ? (
            <p className={styles.resultGuest}>
              You scored {formatNumber(last.score)}. Members would have earned{" "}
              <b>{formatBux(payoutFor(game, last.score))}</b> for that!!! Join free below.
            </p>
          ) : last.kind === "failed" ? (
            <p className={styles.error}>
              You scored {formatNumber(last.score)} but we couldn't pay you: {last.message}{" "}
              {last.message.includes("verification") ? <Link to="/verify">Verify now</Link> : null}
            </p>
          ) : record.isPending ? (
            <p>Sending your score to the BuxBonanza server...</p>
          ) : null}
        </div>
        {member.data === null ? <JoinBox headline="Want Bux for that score?" /> : null}
        <section className={styles.howTo}>
          <h2>How to play</h2>
          <p>{info.blurb}</p>
          <p className={styles.small}>
            Par score: {formatNumber(info.parScore)} pays {formatBux(bux(info.parBux))}. Score
            higher for even more (but with diminishing returns, because of economics).
          </p>
        </section>
      </div>
      <aside className={styles.rail}>
        <AdSlot format="box" />
        <AdSlot format="box" />
      </aside>
    </div>
  )
}
