import "@fontsource/dejavu-sans/400.css"
import "@fontsource/dejavu-sans/700.css"
import { useState, type FormEvent } from "react"
import { SimLink, useTab } from "../../browser/nav.tsx"
import { useSession } from "../kit.ts"
import styles from "./StartSite.module.css"

const NEWS = [
  {
    title:
      "Wayfarer 1.5 released: 312 bugs fixed, 1 reopened by its original reporter - Wayfarer Weblog",
    href: "http://news.wayfarer/2006/wrong-song",
  },
  {
    title:
      "Study finds 94% of email is spam; the other 6% is chain letters from aunts - TechCrunchy",
    href: "http://news.wayfarer/2006/spam-study",
  },
  {
    title: 'Bug #4021 "tabs inside tabs" marked WONTFIX after 900 comments - Planet Wayfarer',
    href: "http://news.wayfarer/2006/tabs-in-tabs",
  },
  {
    title:
      "Experts warn the Internet may be full by 2008, urge readers to close unused tabs - Slashpage",
    href: "http://news.wayfarer/2006/internet-full",
  },
  {
    title: "Standards advocates hold candlelight vigil for the <blink> tag - Valid Markup Weekly",
    href: "http://news.wayfarer/2006/chain-letter",
  },
  {
    title:
      "Nobody knows who has The Password To The Internet, says man who would like it - Boing Boinger",
    href: "http://news.wayfarer/2006/password",
  },
] as const

const POPULAR = [
  { label: "Fetch! Search", href: "http://search.fetch.com/" },
  { label: "Omnivore", href: "http://omnivore.com/" },
  { label: "Wikipedio", href: "http://wikipedio.org/" },
  { label: "The Hamster Dance", href: "http://hamsterdancefans.net/" },
  { label: "Download More RAM", href: "http://downloadmoreram.biz/" },
  { label: "Rate My Mullet", href: "http://ratemymullet.com/" },
] as const

function Globe() {
  return (
    <svg className={styles.globe} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <radialGradient id="wf-globe" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#9ccaf5" />
          <stop offset="0.6" stopColor="#2f6fb5" />
          <stop offset="1" stopColor="#163d6b" />
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="22" fill="url(#wf-globe)" stroke="#163d6b" />
      <path d="M24 5 L30 24 L24 43 L18 24 Z" fill="#fff" />
      <path d="M24 5 L30 24 L18 24 Z" fill="#dfe8f2" />
      <circle cx="24" cy="24" r="3.5" fill="#c33" stroke="#7a1a1a" />
      <ellipse cx="17" cy="13" rx="8" ry="4" fill="#fff" opacity="0.35" />
    </svg>
  )
}

function FetchBox() {
  const [q, setQ] = useState("")
  const tab = useTab()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const text = q.trim()
    tab.open(
      text === ""
        ? "http://search.fetch.com/"
        : `http://search.fetch.com/?q=${encodeURIComponent(text)}`,
    )
  }
  return (
    <search className={styles.search}>
      <form onSubmit={submit}>
        <label className={styles.searchLabel} htmlFor="wf-fetch">
          <span className={styles.fetchMark}>Fetch!</span> Web Search
        </label>
        <div className={styles.searchRow}>
          <input
            id="wf-fetch"
            className={styles.searchInput}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
            placeholder="Search the Web"
          />
          <button className={styles.searchButton} type="submit">
            Search
          </button>
        </div>
      </form>
    </search>
  )
}

function GettingStarted() {
  const session = useSession()
  return (
    <section className={styles.panel} aria-labelledby="wf-start">
      <h2 id="wf-start" className={styles.panelTitle}>
        Getting started with Wayfarer
      </h2>
      <div className={styles.panelBody}>
        {session ? (
          <SimLink className={styles.callout} href="http://mail.omnivore.com/">
            <span className={styles.calloutIcon} aria-hidden="true">
              <svg viewBox="0 0 32 24">
                <rect
                  x="1"
                  y="1"
                  width="30"
                  height="22"
                  fill="#fff"
                  stroke="#163d6b"
                  strokeWidth="2"
                />
                <path d="M1 1 L16 13 L31 1" fill="none" stroke="#163d6b" strokeWidth="2" />
              </svg>
            </span>
            <span>
              <b className={styles.calloutTitle}>Check your OmniMail</b>
              <span className={styles.calloutText}>
                Welcome back, {session.user.displayName}. Your inbox kept busy while you were away.
              </span>
            </span>
          </SimLink>
        ) : (
          <SimLink className={styles.callout} href="http://omnivore.com/signup">
            <span className={styles.calloutIcon} aria-hidden="true">
              <svg viewBox="0 0 32 32">
                <circle cx="16" cy="16" r="15" fill="#ffd447" stroke="#a87b00" strokeWidth="2" />
                <path d="M16 7 V25 M7 16 H25" stroke="#7a5200" strokeWidth="4" />
              </svg>
            </span>
            <span>
              <b className={styles.calloutTitle}>
                New to the Internet? Get a free Omnivore Account
              </b>
              <span className={styles.calloutText}>
                One account gets you email, online banking and a screen name you will regret by
                2009. It only takes a minute to sign up.
              </span>
            </span>
          </SimLink>
        )}
        <ul className={styles.tips}>
          <li>
            Type an address like <code>search.fetch.com</code> in the address bar and press Enter to
            visit a web site.
          </li>
          <li>
            Click the big round Back button to go back. It's the biggest button. You can't miss it.
          </li>
          <li>
            Wayfarer has blocked over 2 billion pop-ups. Found one that got through? File a bug.
          </li>
          <li>Never give your password to anyone who asks for it in an email. Real banks don't.</li>
        </ul>
      </div>
    </section>
  )
}

export default function StartSite() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Globe />
        <div>
          <h1 className={styles.brand}>Wayfarer</h1>
          <p className={styles.version}>Version 1.5 (Build 2006041910)</p>
        </div>
      </header>

      <FetchBox />

      <div className={styles.columns}>
        <div className={styles.main}>
          <GettingStarted />
          <section className={styles.panel} aria-labelledby="wf-news">
            <h2 id="wf-news" className={styles.panelTitle}>
              Wayfarer news
            </h2>
            <ul className={`${styles.panelBody} ${styles.news}`}>
              {NEWS.map((n) => (
                <li key={n.href}>
                  <SimLink href={n.href}>{n.title}</SimLink>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className={styles.side}>
          <section className={styles.panel} aria-labelledby="wf-popular">
            <h2 id="wf-popular" className={styles.panelTitle}>
              Popular sites
            </h2>
            <ul className={`${styles.panelBody} ${styles.popular}`}>
              {POPULAR.map((p) => (
                <li key={p.href}>
                  <SimLink href={p.href}>{p.label}</SimLink>
                </li>
              ))}
            </ul>
          </section>
          <section className={styles.panel} aria-labelledby="wf-did">
            <h2 id="wf-did" className={styles.panelTitle}>
              Did you know?
            </h2>
            <p className={styles.panelBody}>
              Hold Ctrl when you click a link to open it in a new tab. Once you've tried tabbed
              browsing, one window will never be enough. Spread Wayfarer!
            </p>
          </section>
        </aside>
      </div>

      <footer className={styles.footer}>
        <SimLink href="http://wayfarer.org/about">About Wayfarer</SimLink> |{" "}
        <SimLink href="http://wayfarer.org/help">Help</SimLink> |{" "}
        <SimLink href="http://wayfarer.org/privacy">Privacy Policy</SimLink> |{" "}
        <SimLink href="http://wayfarer.org/extensions">Add-ons</SimLink>
        <p className={styles.copyright}>
          Wayfarer is free software built by volunteers. This page is valid XHTML 1.0 Strict.
        </p>
      </footer>
    </div>
  )
}
