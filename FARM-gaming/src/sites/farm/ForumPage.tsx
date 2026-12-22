import { Link, useParams } from "react-router"
import { findThread, SECTIONS } from "./threads.ts"
import styles from "./Farm.module.css"

export function ForumPage() {
  return (
    <>
      <h1 className={styles.title}>b0tfarm forum</h1>
      <p className={styles.small}>rules: no spam (lol), no asking for refunds, be nice to n0b0dy</p>
      {SECTIONS.map((section) => (
        <section key={section.id} aria-labelledby={`forum-${section.id}`}>
          <h2 id={`forum-${section.id}`} className={styles.subtitle}>
            {section.title}
          </h2>
          <p className={styles.small}>{section.blurb}</p>
          <table className={styles.forum}>
            <thead>
              <tr>
                <th scope="col">thread</th>
                <th scope="col">by</th>
                <th scope="col">replies</th>
              </tr>
            </thead>
            <tbody>
              {section.threads.map((t) => (
                <tr key={t.id}>
                  <td>
                    <Link to={`/forum/${t.id}`}>{t.title}</Link>
                  </td>
                  <td>{t.posts[0]?.author}</td>
                  <td>{t.posts.length - 1}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  )
}

export function ThreadPage() {
  const { thread } = useParams()
  const found = thread === undefined ? undefined : findThread(thread)
  if (!found) {
    return (
      <p>
        thread deleted by a mod. <Link to="/forum">back</Link>
      </p>
    )
  }
  const { section, thread: t } = found
  return (
    <>
      <nav aria-label="Breadcrumb">
        <p className={styles.small}>
          <Link to="/forum">forum</Link> &gt; {section.title} &gt;{" "}
          <span aria-current="page">{t.title}</span>
        </p>
      </nav>
      <h1 className={styles.title}>{t.title}</h1>
      {t.posts.map((p, i) => (
        <article key={i} className={styles.post}>
          <header className={styles.postAuthor}>
            <b>{p.author}</b>
            <span>{p.rank}</span>
          </header>
          <div className={styles.postBody}>
            {p.text.split("\n\n").map((para, j) => (
              <p key={j}>{para}</p>
            ))}
            {p.code ? (
              <pre className={styles.code}>
                <code>{p.code}</code>
              </pre>
            ) : null}
            {p.sig ? <p className={styles.sig}>{p.sig}</p> : null}
          </div>
        </article>
      ))}
    </>
  )
}
