import { useSyncExternalStore } from "react"
import { Link, Route, Routes, useSearchParams } from "react-router"
import { AD_SIZES } from "../../ads/contract.ts"
import { allAds } from "../../ads/registry.ts"
import { useApp } from "../../app/context.tsx"
import type { SpanRecord } from "../../runtime/trace.ts"
import styles from "./PageInfo.module.css"

const p95 = (xs: readonly number[]) => {
  if (xs.length === 0) return 0
  const sorted = xs.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
}

function summarize(spans: readonly SpanRecord[]) {
  const groups = new Map<string, SpanRecord[]>()
  for (const s of spans) {
    const key = s.name.startsWith("net ") ? s.name.split(" ").slice(0, 3).join(" ") : s.name
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  return [...groups].map(([name, list]) => ({
    name,
    count: list.length,
    errors: list.filter((s) => !s.ok).length,
    p95: p95(list.map((s) => s.durationMs)),
  }))
}

/**
 * Wayfarer's Page Info window. In-game it's a dull system page; for us it's
 * the live performance monitor: Effect spans, web vitals and long tasks.
 */
export default function PageInfoSite() {
  return (
    <Routes>
      <Route path="/ads" element={<AdGallery />} />
      <Route path="*" element={<Performance />} />
    </Routes>
  )
}

/**
 * Every ad in every format it claims, side by side. For reviewing ads
 * (`node scripts/shoot.ts <dir> member pageinfo.wayfarer/ads?ad=<id>`).
 */
function AdGallery() {
  const [params] = useSearchParams()
  const only = params.get("ad")
  const ads = allAds().filter((a) => !only || a.id === only)
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Ad gallery</h1>
      <p>
        {ads.length} ad{ads.length === 1 ? "" : "s"}.
      </p>
      <nav aria-label="Ads">
        <p>
          {allAds().map((a) => (
            <Link
              key={a.id}
              to={`/ads?ad=${a.id}`}
              className={styles.chip}
              aria-current={a.id === only ? "page" : undefined}
            >
              {a.id}
            </Link>
          ))}
        </p>
      </nav>
      {ads.map((ad) => (
        <section key={ad.id} className={styles.adBlock}>
          <h2 className={styles.heading}>
            {ad.id}: {ad.advertiser} ({ad.href})
          </h2>
          <div className={styles.adRow}>
            {ad.formats.map((format) => (
              <figure key={format} className={styles.adFigure}>
                <div
                  className={styles.adFrame}
                  style={{ width: AD_SIZES[format].width, height: AD_SIZES[format].height }}
                >
                  <ad.Ad format={format} click={() => {}} />
                </div>
                <figcaption>{format}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function Performance() {
  const { traces } = useApp()
  const spans = useSyncExternalStore(traces.subscribe, traces.get, traces.get)
  const rows = summarize(spans).toSorted((a, b) => b.count - a.count)
  const vitals = spans.filter((s) => s.name.startsWith("vital "))
  const latest = new Map(vitals.map((v) => [v.name, v] as const))
  const failures = spans.filter((s) => !s.ok).slice(0, 12)

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Page Info</h1>
      <p>Wayfarer measures every page you load. Slow sites are reported to nobody.</p>

      <h2 className={styles.heading}>Web vitals</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">metric</th>
            <th scope="col">value</th>
            <th scope="col">rating</th>
          </tr>
        </thead>
        <tbody>
          {["vital LCP", "vital CLS", "vital INP", "vital TTFB"].map((name) => {
            const v = [...latest.values()].findLast((x) => x.name === name)
            return (
              <tr key={name} data-bad={(v && !v.ok) || undefined}>
                <th scope="row">{name.slice(6)}</th>
                <td>
                  {v
                    ? name === "vital CLS"
                      ? v.durationMs.toFixed(3)
                      : `${Math.round(v.durationMs)} ms`
                    : "-"}
                </td>
                <td>{v ? String(v.attributes["rating"] ?? "") : "not measured yet"}</td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <h2 className={styles.heading}>Activity (last {spans.length} events)</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">event</th>
            <th scope="col">count</th>
            <th scope="col">errors</th>
            <th scope="col">p95</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} data-bad={r.errors > 0 || undefined}>
              <td>{r.name}</td>
              <td>{r.count}</td>
              <td>{r.errors}</td>
              <td>{Math.round(r.p95)} ms</td>
            </tr>
          ))}
        </tbody>
      </table>

      {failures.length > 0 ? (
        <>
          <h2 className={styles.heading}>Recent errors</h2>
          <ul className={styles.list}>
            {failures.map((f) => (
              <li key={`${f.id}-${f.startMs}`}>
                {f.name}: {f.error ?? "slow"} ({Math.round(f.durationMs)} ms)
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <button type="button" className={styles.button} onClick={() => traces.clear()}>
        Clear
      </button>
    </div>
  )
}
