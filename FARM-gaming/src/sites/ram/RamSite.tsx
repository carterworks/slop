import "@fontsource/press-start-2p/400.css"
import { useEffect, useState } from "react"
import { SimLink } from "../../browser/nav.tsx"
import styles from "./RamSite.module.css"

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "downloading"; readonly percent: number }
  | { readonly kind: "done" }

const STEPS = [
  "Connecting to RAM server (it's in my basement)...",
  "Negotiating megabytes...",
  "Unzipping RAM.zip (this is normal)...",
  "Defragmenting the new RAM...",
  "Installing RAM into Internet Explorer folder...",
  "Telling your computer about the new RAM...",
] as const

const UPSELLS = [
  {
    title: "Download More Hard Drive",
    blurb: "Why delete files when you can download 40 GB of free space? Now with 20% more drive.",
    href: "http://downloadmoreharddrive.biz/",
    price: "FREE*",
  },
  {
    title: "Download a Faster Modem",
    blurb: "Upgrade your 56k to a 112k by downloading a second 56k. Simple math!",
    href: "http://downloadmoremodem.biz/",
    price: "FREE*",
  },
  {
    title: "RAM Doubler Gold Platinum",
    blurb: "Doubles the RAM you just downloaded, then doubles it again while you sleep.",
    href: "http://downloadmoreram.biz/gold",
    price: "$29.95",
  },
  {
    title: "Download More Monitor",
    blurb: "Can't see the whole web page? Download 4 extra inches of screen. Cats not included.",
    href: "http://downloadmoremonitor.biz/",
    price: "$9.95",
  },
] as const

// Slows down near the end, like every real progress bar ever.
const stepFor = (p: number) => (p < 60 ? 3 : p < 90 ? 1.5 : p < 99 ? 0.4 : 0.15)

function Chip() {
  return (
    <svg className={styles.chip} viewBox="0 0 120 40" aria-hidden="true">
      <rect x="2" y="4" width="116" height="26" fill="#1a7a1a" stroke="#0a3a0a" strokeWidth="2" />
      {[10, 34, 58, 82].map((x) => (
        <rect key={x} x={x} y="9" width="18" height="15" fill="#111" />
      ))}
      <rect x="4" y="30" width="112" height="7" fill="#d4a017" />
      {Array.from({ length: 18 }, (_, i) => (
        <rect key={i} x={6 + i * 6.2} y="31" width="3" height="5" fill="#a87b00" />
      ))}
      <rect x="56" y="30" width="6" height="8" fill="#c0c0c0" />
    </svg>
  )
}

function Stars({ n }: { n: number }) {
  return (
    <span className={styles.stars}>
      <span className="visually-hidden">{n} out of 5 stars</span>
      <span aria-hidden="true">
        {"★".repeat(n)}
        <span className={styles.starsOff}>{"★".repeat(5 - n)}</span>
      </span>
    </span>
  )
}

function Downloader() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" })

  useEffect(() => {
    if (phase.kind !== "downloading") return
    const id = setTimeout(() => {
      const next = Math.min(100, phase.percent + stepFor(phase.percent))
      setPhase(next >= 100 ? { kind: "done" } : { kind: "downloading", percent: next })
    }, 60)
    return () => clearTimeout(id)
  }, [phase])

  if (phase.kind === "done") {
    return (
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- holds a heading, and <output> only takes phrasing content
      <div className={styles.done} role="status">
        <h2 className={styles.doneTitle}>Download Complete!</h2>
        <p className={styles.doneBig}>
          Your computer now has <b>2,048 MB of FREE RAM</b>
        </p>
        <p>
          Please restart your computer for the RAM to take effect. If your computer does not feel
          faster, restart it again. Some RAM needs a few restarts to settle in.
        </p>
        <button
          type="button"
          className={styles.bevel}
          onClick={() => setPhase({ kind: "downloading", percent: 0 })}
        >
          Download Even More RAM
        </button>
      </div>
    )
  }

  const percent = phase.kind === "downloading" ? phase.percent : 0
  const step = STEPS[Math.min(STEPS.length - 1, Math.floor((percent / 100) * STEPS.length))]

  return (
    <div className={styles.downloader}>
      <Chip />
      <p className={styles.offer}>
        <b>2,048 MB DDR RAM</b> (PC-3200, Netscape Navigator 4 Compatible, Virus Checked By Gary)
      </p>
      {phase.kind === "idle" ? (
        <button
          type="button"
          className={styles.download}
          onClick={() => setPhase({ kind: "downloading", percent: 0 })}
        >
          DOWNLOAD NOW
        </button>
      ) : (
        <div className={styles.progressBox}>
          <progress
            className={styles.progress}
            aria-label="Downloading RAM"
            max={100}
            value={percent}
          />
          <p className={styles.progressText}>
            {Math.floor(percent)}% complete. {step}
          </p>
          <p className={styles.eta}>
            Estimated time remaining: {percent < 90 ? "about 1 minute" : "about 3 hours"}
          </p>
        </div>
      )}
      <p className={styles.fine}>File size: 2,048 MB | Est. download on 56k: 0.4 seconds</p>
    </div>
  )
}

export default function RamSite() {
  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <header className={styles.header}>
          <h1 className={styles.logo}>
            Download<span className={styles.logoMore}>MORE</span>RAM<span>.biz</span>
          </h1>
          <p className={styles.slogan}>The #1 Source for Free Downloadable Memory Since 1998!</p>
        </header>

        <nav className={styles.nav}>
          <SimLink href="http://downloadmoreram.biz/">Home</SimLink> |{" "}
          <SimLink href="http://downloadmoreram.biz/faq">FAQ</SimLink> |{" "}
          <SimLink href="http://downloadmoreram.biz/testimonials">Testimonials</SimLink> |{" "}
          <SimLink href="http://downloadmoreram.biz/mirrors">Mirrors</SimLink> |{" "}
          <SimLink href="http://downloadmoreram.biz/link-to-us">Link To Us!</SimLink>
        </nav>

        <div className={styles.columns}>
          <div className={styles.main}>
            <section className={styles.box}>
              <h2 className={styles.boxTitle}>Is your computer SLOW???</h2>
              <div className={styles.boxBody}>
                <p>
                  Hi, I'm Gary. I've been helping folks get more RAM since 1998. Tired of waiting
                  for web pages? Does your computer take 10 minutes to open Solitaire? You need more
                  RAM! Instead of driving to the computer store and paying $200, just download it
                  over the Internet like everything else.
                </p>
                <Downloader />
              </div>
            </section>

            <section className={styles.box}>
              <h2 className={styles.boxTitle}>Customers who downloaded RAM also downloaded:</h2>
              <ul className={styles.upsells}>
                {UPSELLS.map((u) => (
                  <li key={u.href} className={styles.upsell}>
                    <SimLink href={u.href} className={styles.upsellTitle}>
                      {u.title}
                    </SimLink>{" "}
                    <span className={styles.price}>{u.price}</span>
                    <p className={styles.upsellBlurb}>{u.blurb}</p>
                  </li>
                ))}
              </ul>
              <p className={styles.fine}>
                *Free with purchase of RAM Doubler Gold Platinum. Shipping and handling for
                downloads is $4.95.
              </p>
            </section>
          </div>

          <aside className={styles.side}>
            <section className={styles.box}>
              <h2 className={styles.boxTitle}>Our Rating</h2>
              <div className={styles.boxBody}>
                <p className={styles.award}>
                  <Stars n={5} />
                  <br />
                  <b>Award Winning!</b> Best RAM Site 1998-2006 (DownloadMoreRAM.biz Awards)
                </p>
                <p className={styles.award}>
                  <Stars n={4} />
                  <br />
                  <b>"Pick of the Week"</b> from Dale at work
                </p>
              </div>
            </section>
            <section className={styles.box}>
              <h2 className={styles.boxTitle}>From Our Guestbook</h2>
              <div className={styles.boxBody}>
                <figure className={styles.quote}>
                  <blockquote>
                    "I downloaded 6 GB of RAM and now my computer is so fast it finishes things
                    before I click them."
                  </blockquote>
                  <figcaption>Gary, Ohio</figcaption>
                </figure>
                <figure className={styles.quote}>
                  <blockquote>"My nephew said this isn't possible. My nephew is wrong."</blockquote>
                  <figcaption>Linda, Florida</figcaption>
                </figure>
              </div>
            </section>
            <div className={styles.counter}>
              You are visitor
              <span className={styles.digits}>0048213</span>
            </div>
          </aside>
        </div>

        <footer className={styles.footer}>
          <p>
            <SimLink href="http://downloadmoreram.biz/privacy">Privacy</SimLink> |{" "}
            <SimLink href="http://downloadmoreram.biz/legal">Legal</SimLink> |{" "}
            <SimLink href="http://downloadmoreram.biz/webmaster">Email the Webmaster</SimLink>
          </p>
          <p>
            Copyright &copy; 1998-2006 DownloadMoreRAM.biz. RAM is a registered trademark of RAM.
            Not responsible for lost data, lost RAM, or lost time.
          </p>
          <p>
            Sorry if the site is slow tonight. My son is playing Quake on the server again.
            -Webmaster Gary
          </p>
        </footer>
      </div>
    </div>
  )
}
