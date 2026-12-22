import "@fontsource/vt323/400.css"
import "@fontsource/silkscreen/400.css"
import { Link, NavLink, Route, Routes } from "react-router"
import { SimLink } from "../../browser/nav.tsx"
import { formatNumber } from "../../lib/money.ts"
import { useSession } from "../kit.ts"
import { ForumPage, ThreadPage } from "./ForumPage.tsx"
import { ShopPage } from "./ShopPage.tsx"
import { VipPage } from "./VipPage.tsx"
import styles from "./Farm.module.css"

const TRACTOR = String.raw`
        ______
       |  __  |___
   ____|_|__|_|   |__
  |  FARMhand v0.9b   |=
  '--(@@)--------(@@@@)'
      ''          ''''
`

export default function FarmSite() {
  return (
    <div className={styles.site}>
      <div className={styles.construction} aria-hidden>
        <span>UNDER CONSTRUCTION</span>
      </div>
      <header className={styles.header}>
        <Link to="/" className={styles.logo}>
          b0tfarm<span>.tk</span>
        </Link>
        <p className={styles.tagline}>ur computer can play games. let it.</p>
      </header>
      <nav className={styles.nav} aria-label="b0tfarm">
        <NavLink to="/" end className={styles.navLink}>
          [home]
        </NavLink>
        <NavLink to="/shop" className={styles.navLink}>
          [shop]
        </NavLink>
        <NavLink to="/forum" className={styles.navLink}>
          [forum]
        </NavLink>
        <VipNav />
      </nav>
      <div className={styles.main}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<ShopPage />} />
          <Route path="/vip" element={<VipPage />} />
          <Route path="/forum" element={<ForumPage />} />
          <Route path="/forum/:thread" element={<ThreadPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </div>
      <footer className={styles.footer}>
        <p>
          best viewed in Wayfarer 2.0 at 800x600 |{" "}
          <SimLink href="http://b0tfarm.tk/forum">forum</SimLink> | no refunds | not affiliated w/
          buxbonanza (they hate us)
        </p>
        <p className={styles.counter}>
          visitors: <span>{formatNumber(1337)}</span>
        </p>
        <p className={styles.webring}>
          <SimLink href="http://h4x0r-webring.tk/prev">&lt;&lt; prev</SimLink> | h4x0r webring |{" "}
          <SimLink href="http://h4x0r-webring.tk/next">next &gt;&gt;</SimLink>
        </p>
      </footer>
    </div>
  )
}

function VipNav() {
  const invited = useSession()?.story.flags.vipInvited !== undefined
  if (!invited) return null
  return (
    <NavLink to="/vip" className={styles.navVip}>
      [VIP]
    </NavLink>
  )
}

function Home() {
  return (
    <>
      <pre className={styles.ascii} aria-hidden="true">
        {TRACTOR}
      </pre>
      <h1 className={styles.title}>FARMhand: the bux farming extension</h1>
      <p>
        tired of clicking gophers all day like some kind of animal? FARMhand is a browser extension
        that plays buxbonanza games FOR U. u give it a few rules (WHEN this DO that, no coding, dont
        panic) and ur bot plays the game over and over and over while u do literally anything else.
      </p>
      <ul className={styles.list}>
        <li>runs in the background while u browse</li>
        <li>rule blocks for every game. ur bot only touches the game. ur bank is ur problem</li>
        <li>upgradeable: smarter blocks, reflexes, more bots, turbo mode</li>
        <li>100% undetectable* (*detectable)</li>
      </ul>
      <p className={styles.cta}>
        <Link to="/shop" className={styles.button}>
          GET FARMHAND
        </Link>
      </p>
      <h2 className={styles.subtitle}>testimonials</h2>
      <figure className={styles.quote}>
        <blockquote>
          "i went to sleep and woke up with 40,000 bux. my mom thinks im a genius"
        </blockquote>{" "}
        <figcaption>- d4nk_m3m3r</figcaption>
      </figure>
      <figure className={styles.quote}>
        <blockquote>"it works"</blockquote> <figcaption>- n0b0dy (the guy who made it)</figcaption>
      </figure>
    </>
  )
}

function NotFound() {
  return (
    <>
      <h1 className={styles.title}>404</h1>
      <p>
        this page got v& or never existed. <Link to="/">go home</Link>
      </p>
    </>
  )
}
