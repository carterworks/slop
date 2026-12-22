import "@fontsource/anton/400.css"
import "@fontsource/dejavu-sans/400.css"
import { useState, type FormEvent } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { useWorld } from "../../app/context.tsx"
import { SimLink, useTab } from "../../browser/nav.tsx"
import { search } from "./index.ts"
import styles from "./FetchSite.module.css"

function Dog({ small = false }: { small?: boolean }) {
  return (
    <svg
      className={small ? styles.dogSmall : styles.dog}
      viewBox="0 0 120 100"
      role="img"
      aria-label="Rex the Fetch! dog holding a tennis ball"
    >
      <path d="M22 18 Q8 22 10 52 Q14 62 24 56 Q30 36 34 24 Z" fill="#5e3b0f" />
      <path d="M98 18 Q112 22 110 52 Q106 62 96 56 Q90 36 86 24 Z" fill="#5e3b0f" />
      <ellipse cx="60" cy="46" rx="36" ry="32" fill="#c9893a" />
      <ellipse cx="60" cy="64" rx="22" ry="16" fill="#f0d2a0" />
      <ellipse cx="46" cy="40" rx="9" ry="10" fill="#fff" />
      <ellipse cx="74" cy="40" rx="9" ry="10" fill="#fff" />
      <circle cx="48" cy="42" r="5" fill="#1b1006" />
      <circle cx="72" cy="42" r="5" fill="#1b1006" />
      <circle cx="49.5" cy="40" r="1.6" fill="#fff" />
      <circle cx="73.5" cy="40" r="1.6" fill="#fff" />
      <path d="M38 28 Q46 24 54 29" stroke="#5e3b0f" strokeWidth="3" fill="none" />
      <path d="M66 29 Q74 24 82 28" stroke="#5e3b0f" strokeWidth="3" fill="none" />
      <ellipse cx="60" cy="56" rx="7" ry="5" fill="#2a1505" />
      <path d="M60 61 V66" stroke="#2a1505" strokeWidth="2" />
      <circle cx="60" cy="80" r="13" fill="#f2c230" stroke="#b08a10" strokeWidth="2" />
      <path d="M48 76 Q60 84 72 76" stroke="#fff" strokeWidth="2.5" fill="none" />
      <path d="M44 72 Q50 82 60 70 Q70 82 76 72" stroke="#7a4a14" strokeWidth="2" fill="none" />
    </svg>
  )
}

function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className={small ? styles.logoSmall : styles.logo}>
      <Dog small={small} />
      <span className={styles.wordmark}>
        Fetch<span className={styles.bang}>!</span>
      </span>
    </span>
  )
}

function SearchBox(props: { initial: string; compact?: boolean }) {
  const [q, setQ] = useState(props.initial)
  const navigate = useNavigate()
  const tab = useTab()
  const farmUnlocked = useWorld((w) => w.profile?.story.flags.farmSpamSent !== undefined)

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const submitter = (e.nativeEvent as SubmitEvent).submitter
    const text = q.trim()
    if (text === "") return
    if (submitter?.getAttribute("name") === "lucky") {
      const hit = search(text, { farmUnlocked }).lucky
      if (hit) {
        tab.open(hit.url)
        return
      }
    }
    navigate(`/?q=${encodeURIComponent(text)}`)
  }

  return (
    <search className={props.compact ? styles.formCompact : styles.form}>
      <form className={styles.searchForm} onSubmit={submit}>
        <input
          className={styles.input}
          type="search"
          name="q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search the web"
          autoComplete="off"
          maxLength={256}
        />
        <span className={styles.buttons}>
          <button className={styles.button} type="submit" name="fetch">
            Fetch it!
          </button>
          <button className={styles.button} type="submit" name="lucky">
            Go Get It, Boy!
          </button>
        </span>
      </form>
    </search>
  )
}

const Footer = () => (
  <footer className={styles.footer}>
    <nav className={styles.footerNav}>
      <SimLink href="http://fetch.com/ads">Advertise with Fetch!</SimLink> |{" "}
      <SimLink href="http://fetch.com/about">About Rex</SimLink> |{" "}
      <SimLink href="http://fetch.com/jobs">Jobs (must love dogs)</SimLink> |{" "}
      <SimLink href="http://start.wayfarer/">Make Fetch! your home page (he'd love that)</SimLink>
    </nav>
    <p>&copy;2006 Fetch! Inc. You'll come back, right?</p>
  </footer>
)

function Home() {
  return (
    <div className={styles.home}>
      <h1 className={styles.homeLogo}>
        <Logo />
      </h1>
      <nav className={styles.tabs} aria-label="Search type">
        <b>Web</b> <SimLink href="http://images.fetch.com/">Images</SimLink>{" "}
        <SimLink href="http://groups.fetch.com/">Groups</SimLink>{" "}
        <SimLink href="http://news.fetch.com/">News</SimLink>{" "}
        <SimLink href="http://bones.fetch.com/">Bones</SimLink>
      </nav>
      <SearchBox initial="" />
      <p className={styles.tagline}>
        Rex has sniffed <b>8,168,684,336</b> web pages. Throw him a search!
      </p>
      <Footer />
    </div>
  )
}

const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "")

function Results({ query }: { query: string }) {
  const farmUnlocked = useWorld((w) => w.profile?.story.flags.farmSpamSent !== undefined)
  const { results, didYouMean, exact } = search(query, { farmUnlocked })
  // A fake but stable-looking count, since a real engine always found millions.
  const total = (results.length * 1_234_567 + query.length * 98_765).toLocaleString("en-US")

  return (
    <div className={styles.results}>
      <header className={styles.resultsHeader}>
        <Link to="/" className={styles.headerLogo} aria-label="Fetch! home">
          <Logo small />
        </Link>
        <SearchBox key={query} initial={query} compact />
      </header>
      <div className={styles.statBar}>
        <b>Web</b>
        <span>
          Results <b>1</b> - <b>{results.length}</b> of about <b>{total}</b> for <b>{query}</b>. (0.
          {(query.length % 9) + 1}2 seconds)
        </span>
      </div>
      {didYouMean !== null && (
        <p className={styles.didYouMean}>
          Did you mean: <Link to={`/?q=${encodeURIComponent(didYouMean)}`}>{didYouMean}</Link>
          <span className={styles.dym}>
            {" "}
            Rex dug everywhere for "{query}" and brought you these instead. Are they good? Good
            stuff?
          </span>
        </p>
      )}
      <h1 className="visually-hidden">Results for {query}</h1>
      <ol className={styles.list}>
        {results.map((r) => (
          <li key={r.url} className={styles.result}>
            <h2 className={styles.resultHeading}>
              <SimLink className={styles.title} href={r.url}>
                {r.title}
              </SimLink>
            </h2>
            <p className={styles.snippet}>{r.snippet}</p>
            <span className={styles.url}>
              {shortUrl(r.url)} - {(r.snippet.length / 10).toFixed(0)}k -{" "}
            </span>
            <SimLink
              className={styles.cached}
              href={`http://cache.fetch.com/${encodeURIComponent(shortUrl(r.url))}`}
            >
              Cached
            </SimLink>
          </li>
        ))}
      </ol>
      {exact && (
        <nav aria-label="Result pages">
          <p className={styles.pager}>
            Result Page: <b aria-current="page">1</b>{" "}
            {[2, 3, 4, 5].map((n) => (
              <SimLink
                key={n}
                href={`http://search.fetch.com/page${n}?q=${encodeURIComponent(query)}`}
              >
                {n}
              </SimLink>
            ))}{" "}
            <span className={styles.pagerDog}>Fe-e-e-e-tch!</span>
          </p>
        </nav>
      )}
      <div className={styles.bottomSearch}>
        <SearchBox key={query} initial={query} compact />
      </div>
      <Footer />
    </div>
  )
}

export default function FetchSite() {
  const [params] = useSearchParams()
  const q = params.get("q")?.trim() ?? ""
  return <div className={styles.page}>{q === "" ? <Home /> : <Results query={q} />}</div>
}
