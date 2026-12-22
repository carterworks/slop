import { lazy, type ComponentType, type LazyExoticComponent } from "react"

export type SiteDefinition = {
  readonly host: string
  readonly name: string
  /** 16x16 SVG markup for the tab and address bar. */
  readonly favicon: string
  readonly Component: LazyExoticComponent<ComponentType>
}

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${body}</svg>`

export const FAVICONS = {
  wayfarer: svg(
    '<circle cx="8" cy="8" r="7" fill="#2f6fb5" stroke="#163d6b"/><path d="M8 2 L10 8 L8 14 L6 8 Z" fill="#fff"/><circle cx="8" cy="8" r="1.4" fill="#c33"/>',
  ),
  fetch: svg(
    '<rect x="1" y="3" width="14" height="10" rx="3" fill="#e8a33d"/><circle cx="5" cy="7" r="1.2" fill="#000"/><circle cx="11" cy="7" r="1.2" fill="#000"/><ellipse cx="8" cy="10" rx="2" ry="1.2" fill="#5a2d0c"/><rect x="0" y="2" width="3" height="6" rx="1" fill="#8a5a1c"/><rect x="13" y="2" width="3" height="6" rx="1" fill="#8a5a1c"/>',
  ),
  omnivore: svg(
    '<rect width="16" height="16" rx="3" fill="#6a2bbf"/><path d="M3 11 Q8 2 13 11" stroke="#ffd447" stroke-width="2.2" fill="none"/><circle cx="8" cy="11" r="2" fill="#ffd447"/>',
  ),
  mail: svg(
    '<rect x="1" y="3" width="14" height="10" fill="#fff" stroke="#6a2bbf"/><path d="M1 3 L8 9 L15 3" stroke="#6a2bbf" fill="none"/><rect x="10" y="10" width="5" height="5" fill="#ff8a00"/>',
  ),
  bank: svg(
    '<rect width="16" height="16" fill="#123a63"/><path d="M2 6 L8 2 L14 6 Z" fill="#d9c27a"/><rect x="3" y="7" width="2" height="5" fill="#d9c27a"/><rect x="7" y="7" width="2" height="5" fill="#d9c27a"/><rect x="11" y="7" width="2" height="5" fill="#d9c27a"/><rect x="2" y="13" width="12" height="1.5" fill="#d9c27a"/>',
  ),
  bux: svg(
    '<circle cx="8" cy="8" r="7.5" fill="#ffdd00" stroke="#e00"/><text x="8" y="12.5" font-size="12" font-weight="900" text-anchor="middle" fill="#e00" font-family="Arial">$</text>',
  ),
  farm: svg(
    '<rect width="16" height="16" fill="#000"/><rect x="2" y="6" width="8" height="5" fill="#39ff14"/><rect x="7" y="3" width="3" height="3" fill="#39ff14"/><circle cx="4" cy="12" r="2.5" fill="#111" stroke="#39ff14"/><circle cx="12" cy="11" r="3.5" fill="#111" stroke="#39ff14"/>',
  ),
  ram: svg(
    '<rect x="1" y="5" width="14" height="6" fill="#1a7a1a"/><rect x="3" y="6" width="2" height="3" fill="#111"/><rect x="6" y="6" width="2" height="3" fill="#111"/><rect x="9" y="6" width="2" height="3" fill="#111"/><rect x="12" y="6" width="2" height="3" fill="#111"/><rect x="2" y="11" width="12" height="2" fill="#d4a017"/>',
  ),
  gary: svg(
    '<rect width="16" height="16" fill="#c0c0c0"/><rect x="3" y="7" width="10" height="7" fill="#000080"/><path d="M5 7 V5 a3 3 0 0 1 6 0 V7" stroke="#000080" stroke-width="2" fill="none"/><rect x="7" y="9" width="2" height="3" fill="#ffd800"/>',
  ),
  internet: svg(
    '<rect width="16" height="16" fill="#000"/><circle cx="8" cy="8" r="6" fill="none" stroke="#fff"/><ellipse cx="8" cy="8" rx="2.5" ry="6" fill="none" stroke="#fff"/><path d="M2 8 H14" stroke="#fff"/>',
  ),
  error: svg(
    '<path d="M8 1 L15 14 H1 Z" fill="#ffcc00" stroke="#7a5a00"/><rect x="7.2" y="5" width="1.6" height="5" fill="#000"/><rect x="7.2" y="11" width="1.6" height="1.6" fill="#000"/>',
  ),
} as const

export const SITES: readonly SiteDefinition[] = [
  {
    host: "start.wayfarer",
    name: "Wayfarer Start Page",
    favicon: FAVICONS.wayfarer,
    Component: lazy(() => import("./start/StartSite.tsx")),
  },
  {
    host: "search.fetch.com",
    name: "Fetch! Search",
    favicon: FAVICONS.fetch,
    Component: lazy(() => import("./fetch/FetchSite.tsx")),
  },
  {
    host: "omnivore.com",
    name: "Omnivore",
    favicon: FAVICONS.omnivore,
    Component: lazy(() => import("./omnivore/OmnivoreSite.tsx")),
  },
  {
    host: "mail.omnivore.com",
    name: "OmniMail",
    favicon: FAVICONS.mail,
    Component: lazy(() => import("./mail/MailSite.tsx")),
  },
  {
    host: "bank.omnivore.com",
    name: "Omnivore Bank",
    favicon: FAVICONS.bank,
    Component: lazy(() => import("./bank/BankSite.tsx")),
  },
  {
    host: "buxbonanza.biz",
    name: "BuxBonanza",
    favicon: FAVICONS.bux,
    Component: lazy(() => import("./bux/BuxSite.tsx")),
  },
  {
    host: "b0tfarm.tk",
    name: "b0tfarm",
    favicon: FAVICONS.farm,
    Component: lazy(() => import("./farm/FarmSite.tsx")),
  },
  {
    host: "downloadmoreram.biz",
    name: "Download More RAM",
    favicon: FAVICONS.ram,
    Component: lazy(() => import("./ram/RamSite.tsx")),
  },
  {
    host: "pageinfo.wayfarer",
    name: "Page Info",
    favicon: FAVICONS.wayfarer,
    Component: lazy(() => import("./pageinfo/PageInfoSite.tsx")),
  },
  {
    host: "passwordtotheinternet.com",
    name: "PasswordToTheInternet.com",
    favicon: FAVICONS.gary,
    Component: lazy(() => import("./gary/GarySite.tsx")),
  },
  {
    host: "the.internet",
    name: "The Internet",
    favicon: FAVICONS.internet,
    Component: lazy(() => import("./internet/InternetSite.tsx")),
  },
]

const BY_HOST = new Map(SITES.map((s) => [s.host, s]))

export const siteFor = (host: string): SiteDefinition | undefined => BY_HOST.get(host)

export const faviconUrl = (markup: string) => `data:image/svg+xml,${encodeURIComponent(markup)}`
