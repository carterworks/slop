import "@fontsource/press-start-2p/400.css"
import { useMachine } from "@xstate/react"
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type JSX } from "react"
import { StageInputContext, type StageInput } from "./input.ts"
import { timeLeft } from "./contract.ts"
import { gameById, type GameId } from "./registry.ts"
import { uiFor } from "./ui.ts"
import { sessionMachine, type GameAction } from "./session.ts"
import styles from "./GameStage.module.css"

export type GameStageProps = {
  readonly game: GameId
  readonly onFinish: (score: number) => void
}

// A long frame (tab switch, GC pause, breakpoint) shouldn't eat the clock.
const MAX_DT = 100

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}

const useDocumentVisible = () =>
  useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "visible",
    () => true,
  )

export function GameStage(props: GameStageProps): JSX.Element {
  // A different game is a different movie; never carry state across.
  return <Stage key={props.game} {...props} />
}

function Stage({ game, onFinish }: GameStageProps) {
  const finishRef = useRef(onFinish)
  useEffect(() => {
    finishRef.current = onFinish
  })
  const [snapshot, send, actor] = useMachine(sessionMachine, {
    input: { game, onFinish: (score: number) => finishRef.current(score) },
  })
  const rootRef = useRef<HTMLDivElement>(null)
  const playing = snapshot.matches("playing")
  const docVisible = useDocumentVisible()

  useEffect(() => {
    if (!playing || !docVisible) return
    let last: number | null = null
    let frame = 0
    const loop = (now: number) => {
      // Background browser tabs inside the game are display:none but keep rendering.
      const shown = rootRef.current?.checkVisibility() ?? false
      if (shown && last !== null) send({ type: "TICK", dt: Math.min(MAX_DT, now - last) })
      last = shown ? now : null
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [playing, docVisible, send])

  const counting = snapshot.matches("countdown")
  useEffect(() => {
    // The portal's header pushes the stage below the fold; bring it fully into view to play.
    if (!counting) return
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches
    rootRef.current?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" })
  }, [counting])

  const active = useCallback(
    () => actor.getSnapshot().matches("playing") && (rootRef.current?.checkVisibility() ?? false),
    [actor],
  )
  const input = useMemo<StageInput>(() => ({ active }), [active])
  const act = useCallback((action: GameAction) => send({ type: "ACT", action }), [send])

  const { play, count } = snapshot.context
  const def = gameById(play.game)
  const model = def.model
  const ui = uiFor(play.game)
  const score = model.score(play.state)
  const left = timeLeft(model, play.state)
  const fraction = left / model.durationMs
  const info = def

  return (
    <div
      className={styles.root}
      ref={rootRef}
      data-game-stage
      data-playing={playing || counting || undefined}
    >
      <div className={`${styles.stage} ${ui.skin}`} data-game={game}>
        {ui.Hud ? (
          <ui.Hud
            state={play.state}
            score={score}
            timeLeftMs={left}
            durationMs={model.durationMs}
          />
        ) : (
          <div className={styles.hud}>
            <div className={styles.score}>
              <span className={styles.hudLabel}>SCORE</span>
              <span className={styles.scoreValue} data-testid="score">
                {score}
              </span>
            </div>
            <div className={styles.clock}>
              <progress
                className={styles.timer}
                data-low={fraction < 0.25 || undefined}
                aria-label="Time left"
                value={fraction}
              />
              <span className={styles.seconds}>{Math.ceil(left / 1000)}</span>
            </div>
            <div className={styles.extra}>{ui.status(play.state)}</div>
          </div>
        )}
        <div className={styles.field}>
          <StageInputContext value={input}>
            <ui.View state={play.state} act={act} />
          </StageInputContext>
        </div>
        {snapshot.matches("title") && ui.Title ? (
          <div className={styles.custom}>
            <ui.Title
              title={info.title}
              howToPlay={info.howToPlay}
              keysHint={info.keysHint}
              start={() => send({ type: "START" })}
            />
          </div>
        ) : snapshot.matches("title") ? (
          <div className={styles.titleCard}>
            {ui.TitleArt ? <ui.TitleArt /> : null}
            <h2 className={styles.title}>{info.title}</h2>
            <p className={styles.hint}>
              {info.howToPlay}
              {info.keysHint ? <span className={styles.keysHint}> {info.keysHint}</span> : null}
            </p>
            <button
              type="button"
              className={styles.bigButton}
              onClick={() => send({ type: "START" })}
            >
              CLICK TO PLAY!
            </button>
            <p className={styles.copyright}>(c) 2006 BuxBonanza Games</p>
          </div>
        ) : snapshot.matches("countdown") && ui.Countdown ? (
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a game's own markup, and <output> only takes phrasing content
          <div className={styles.custom} role="status">
            <ui.Countdown count={count} />
          </div>
        ) : snapshot.matches("countdown") ? (
          <output className={styles.countdown}>
            <span key={count} className={styles.count}>
              {count}
            </span>
          </output>
        ) : snapshot.matches("over") && ui.Over ? (
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a game's own markup, and <output> only takes phrasing content
          <div className={styles.custom} role="status">
            <ui.Over
              state={play.state}
              score={score}
              finished={model.finished(play.state)}
              again={() => send({ type: "AGAIN" })}
            />
          </div>
        ) : snapshot.matches("over") ? (
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- holds a heading, and <output> only takes phrasing content
          <div className={styles.gameOver} role="status">
            <h2 className={styles.overTitle}>
              {model.finished(play.state) ? "GAME OVER" : "TIME'S UP!"}
            </h2>
            <p className={styles.overLabel}>Your score:</p>
            <p className={styles.finalScore} data-testid="final-score">
              {score}
            </p>
            <button
              type="button"
              className={styles.bigButton}
              onClick={() => send({ type: "AGAIN" })}
            >
              PLAY AGAIN
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
