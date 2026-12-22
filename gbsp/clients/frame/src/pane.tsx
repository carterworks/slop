import { useSyncExternalStore, type ReactNode } from "react";
import styles from "./pane.module.css";

const WIDE = "(min-width: 900px)";
const subscribe = (changed: () => void) => {
  const media = matchMedia(WIDE);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
};

// Wide enough for what is opened to sit in a pane beside the list rather than under its row.
export const useWide = () => useSyncExternalStore(subscribe, () => matchMedia(WIDE).matches);

// A list, and beside it, when the screen is wide, the pane that shows what is opened in it.
export function Paned({ children, pane, part }: { children: ReactNode; pane?: ReactNode; part: string }) {
  return (
    <div className={pane === undefined ? styles.paned : `${styles.paned} ${styles.split}`} data-part={part}>
      <div className={styles.list}>{children}</div>
      {pane !== undefined && (
        <div className={styles.pane} data-part="pane">
          {pane}
        </div>
      )}
    </div>
  );
}

// Words for a screen reader that the page shows another way, such as by a mark's colour.
export const Unseen = ({ children }: { children: ReactNode }) => <span className={styles.unseen}>{children}</span>;

// Quests and perks hold no icons, so comparing them as JSON is enough; rows with icons use same.ts.
export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
