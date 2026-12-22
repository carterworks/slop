import { SimLink } from "./nav.tsx"
import styles from "./NotFoundPage.module.css"

const PARKED_TLDS = /\.(com|net|org|info|biz|us|tv|cc)$/

const RELATED = [
  "Free Ringtones",
  "Cheap Flights",
  "Download More RAM",
  "Make Money Online",
  "Free Games Win Cash",
  "Hot Singles",
  "Refinance Now",
  "Spyware Removal",
] as const

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)

/**
 * Unknown hosts are mostly parked domains, the way most typo'd addresses
 * were in 2006; anything else gets the browser's own error page.
 */
export function NotFoundPage({ host }: { host: string }) {
  return PARKED_TLDS.test(host) ? <ParkedDomain host={host} /> : <ServerNotFound host={host} />
}

function ParkedDomain({ host }: { host: string }) {
  const start = hash(host) % RELATED.length
  const related = [...RELATED.slice(start), ...RELATED.slice(0, start)].slice(0, 6)
  return (
    <div className={styles.parked}>
      <div className={styles.parkedBox}>
        <h1 className={styles.parkedTitle}>{host}</h1>
        <p className={styles.parkedForSale}>
          This domain may be for sale!{" "}
          <SimLink href="http://domainsitter.net/buy">Inquire now</SimLink>
        </p>
        <h2 className={styles.parkedHeading}>Related Searches:</h2>
        <ul className={styles.parkedList}>
          {related.map((r) => (
            <li key={r}>
              <SimLink href={`http://search.fetch.com/?q=${encodeURIComponent(r.toLowerCase())}`}>
                {r}
              </SimLink>
            </li>
          ))}
          <li>
            <SimLink href="http://buxbonanza.biz/">Get Paid To Play Games</SimLink>
          </li>
        </ul>
        <p className={styles.parkedFine}>
          This page is provided courtesy of DomainSitter.net, the Internet's #1 domain parking
          service. The owner of {host} has not put up a web site yet. They have been busy.
        </p>
      </div>
    </div>
  )
}

function ServerNotFound({ host }: { host: string }) {
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Server not found</h1>
      <p>Wayfarer can't find the server at {host}.</p>
      <ul className={styles.list}>
        <li>
          Check the address for typing errors such as <b>ww</b>.example.com instead of <b>www</b>
          .example.com
        </li>
        <li>If you are unable to load any pages, check your computer's network connection.</li>
        <li>
          If your computer or network is protected by a firewall or proxy, make sure that Wayfarer
          is permitted to access the Web.
        </li>
      </ul>
      <SimLink
        className={styles.button}
        href={`http://search.fetch.com/?q=${encodeURIComponent(host)}`}
      >
        Try Again
      </SimLink>
    </div>
  )
}
