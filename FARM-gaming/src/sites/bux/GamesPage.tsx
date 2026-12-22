import { GAME_IDS } from "../../games/registry.ts"
import { AdSlot } from "../../ads/AdSlot.tsx"
import { GameTile } from "./GameTile.tsx"
import { useMembership } from "./useMember.ts"
import styles from "./Bux.module.css"

export function GamesPage() {
  const member = useMembership()
  return (
    <div className={styles.withRail}>
      <div>
        <h1 className={styles.sectionTitle}>The Game Zone</h1>
        <p>
          Pick a game, play your best, earn Bux! Higher scores = MORE BUX. Play as much as you want,
          there is NO LIMIT!!!*
        </p>
        <ul className={styles.tiles}>
          {GAME_IDS.map((id) => (
            <li key={id}>
              <GameTile id={id} best={member.data?.best[id]} heading="h2" />
            </li>
          ))}
        </ul>
        <p className={styles.small}>*Unlimited for HUMANS. Robots must verify they are human.</p>
      </div>
      <aside className={styles.rail}>
        <AdSlot format="box" />
      </aside>
    </div>
  )
}
