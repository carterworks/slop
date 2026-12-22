import { Link } from "react-router"
import { GAME_IDS } from "../../games/registry.ts"
import { formatBux } from "../../lib/money.ts"
import { JoinBox } from "./BuxFrame.tsx"
import { GameTile } from "./GameTile.tsx"
import { useMembership } from "./useMember.ts"
import styles from "./Bux.module.css"

export function HomePage() {
  const member = useMembership()
  if (member.data === undefined) return <p className={styles.loading}>Loading the FUN...</p>
  return (
    <>
      {member.data ? (
        <section className={styles.welcome}>
          <h1 className={styles.shout}>Welcome back, superstar!!!</h1>
          <p>
            You have <b>{formatBux(member.data.balance)}</b> waiting. You've played{" "}
            <b>{member.data.gamesPlayed}</b> games and earned{" "}
            <b>{formatBux(member.data.lifetime)}</b> all-time. Keep it up and you could be our next
            Brenda!
          </p>
          <div className={styles.actions}>
            <Link to="/games" className={styles.bigButton}>
              PLAY NOW
            </Link>
            <Link to="/cashout" className={styles.moneyButton}>
              Cash Out $$$
            </Link>
          </div>
        </section>
      ) : (
        <>
          <section className={styles.hero}>
            <h1 className={styles.heroTitle}>GET PAID TO PLAY GAMES!!!</h1>
            <p className={styles.heroText}>
              It's true. Every game you play on BuxBonanza earns you <b>Bux</b>, and Bux turn into{" "}
              <b>REAL MONEY</b> in your bank account. Our members have been paid over{" "}
              <b>$1,000,000*</b> since 2005.
            </p>
            <ol className={styles.steps}>
              <li>
                <b>Join FREE</b> with your Omnivore Account
              </li>
              <li>
                <b>Play</b> fun games like Bonk-a-Gopher
              </li>
              <li>
                <b>Cash out</b> straight to your bank
              </li>
            </ol>
            <p className={styles.small}>*in Bux</p>
          </section>
          <JoinBox headline="Join now and get 250 FREE BUX!!!" />
        </>
      )}
      <h2 className={styles.sectionTitle}>Today's HOT games</h2>
      <ul className={styles.tiles}>
        {GAME_IDS.map((id) => (
          <li key={id}>
            <GameTile id={id} best={member.data?.best[id]} heading="h3" />
          </li>
        ))}
      </ul>
      <figure className={styles.testimonial}>
        <blockquote>
          <p>
            "I was skeptical at first but now I make enough Bux every week to buy almost a whole
            sandwich. BuxBonanza changed my life!!!"
          </p>
        </blockquote>
        <figcaption className={styles.small}>Gary P., Duluth MN, member since 2005</figcaption>
      </figure>
    </>
  )
}
