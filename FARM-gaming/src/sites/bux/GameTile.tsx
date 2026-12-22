import { Link } from "react-router"
import { gameById, type GameId } from "../../games/registry.ts"
import { uiFor } from "../../games/ui.ts"
import { formatNumber } from "../../lib/money.ts"
import styles from "./Bux.module.css"

export function GameTile({
  id,
  best,
  heading: Heading,
}: {
  id: GameId
  best: number | undefined
  heading: "h2" | "h3"
}) {
  const info = gameById(id)
  const { Thumb } = uiFor(id)
  return (
    <article className={styles.tile} data-game={id}>
      <Link to={`/play/${id}`} className={styles.tileArt} aria-label={`Play ${info.title}`}>
        <Thumb />
        <span className={styles.tileBadge}>{info.badge}</span>
      </Link>
      <Heading className={styles.tileTitle}>{info.title}</Heading>
      <p className={styles.tileBlurb}>{info.blurb}</p>
      <p className={styles.tilePay}>
        Pays up to <b>{formatNumber(Math.round(info.parBux * 1.6))}+ Bux</b> | Played{" "}
        {formatNumber(info.plays)} times
        {best !== undefined ? ` | Your best: ${formatNumber(best)}` : ""}
      </p>
      <Link to={`/play/${id}`} className={styles.tilePlay}>
        PLAY NOW!
      </Link>
    </article>
  )
}
