import "./base.css";
import type { View } from "./frame";
import styles from "./links.module.css";

// Plain data, so the list can later come from the game's declaration in the hub.
export interface Link {
  title: string;
  url: string;
  // What kind of page it is, such as "a fan wiki; pages past the first may spoil the game".
  note: string;
}

// Only a navigation: nothing is fetched from these sites, not even an icon.
function Item({ title, url, note }: Link) {
  const address = new URL(url);
  if (address.protocol !== "https:" && address.protocol !== "http:") throw new Error(`not a web address: ${url}`);
  return (
    <li className={styles.item} data-part="link-item" data-box>
      <a className={styles.link} data-part="link" href={address.href} target="_blank" rel="noopener noreferrer">
        {title}
        <span className={styles.host} data-part="link-host">
          {address.host}
        </span>
      </a>
      <p className={styles.note}>{note}</p>
    </li>
  );
}

export function LinksPart({ links }: { links: Link[] }) {
  return (
    <div className={styles.links} data-part="links">
      <p data-part="links-intro">These are other people's pages, not part of GBSP or the game. Each opens in a new browser tab.</p>
      <ul className={styles.list} data-part="links-list">
        {links.map((link) => (
          <Item key={link.url} {...link} />
        ))}
      </ul>
    </div>
  );
}

export const linksView = <R,>(links: Link[]): View<R> => ({
  name: "Links",
  show: () => <LinksPart links={links} />,
});
