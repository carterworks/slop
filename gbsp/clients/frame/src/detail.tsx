import "./base.css";
import { Popover } from "@base-ui/react/popover";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./detail.module.css";

export interface Fact {
  name: string;
  value: string;
}

// What a tap on a thing opens: its name, the game's words for it, its numbers and its picture.
export interface Detail {
  name: string;
  text?: string;
  facts?: Fact[];
  picture?: ReactNode;
}

const Show = createContext<(detail: Detail, from: HTMLElement) => void>(() => {});

export const useDetail = () => useContext(Show);

export const Facts = ({ facts, part = "facts" }: { facts: Fact[]; part?: string }) => (
  <dl className={styles.facts} data-part={part}>
    {facts.map((f) => (
      <div key={f.name}>
        <dt>{f.name}</dt>
        <dd>{f.value}</dd>
      </div>
    ))}
  </dl>
);

// One popup for a whole part, anchored to what was tapped: a Base UI trigger on each of hundreds
// of slots would cost every refresh, so a slot is a plain button that calls useDetail().
export function Details({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<{ detail: Detail; time: number } | null>(null);
  const [open, setOpen] = useState(false);
  const from = useRef<HTMLElement | null>(null);
  const show = useCallback((detail: Detail, element: HTMLElement) => {
    from.current = element;
    setShown((was) => ({ detail, time: (was?.time ?? 0) + 1 }));
    setOpen(true);
  }, []);
  // What it was opened from can leave with a refresh, as a spell does when it is bought.
  useEffect(() => {
    if (open && !from.current?.isConnected) setOpen(false);
  });
  return (
    <Show.Provider value={show}>
      {children}
      {shown && (
        // A fresh popup for each detail opened: one reopened while it is still closing, as when the
        // player taps another slot, gives the focus to nothing when it next closes.
        <Popover.Root key={shown.time} open={open} onOpenChange={setOpen}>
          <Popover.Portal>
            <Popover.Positioner className={styles.positioner} anchor={from} side="bottom" sideOffset={6} collisionPadding={8}>
              <Popover.Popup className={styles.detail} data-part="detail" data-box finalFocus={from}>
                <div className={styles.head}>
                  <Popover.Title className={styles.name} data-part="detail-name">
                    {shown.detail.name}
                  </Popover.Title>
                  <Popover.Close className={styles.close} data-part="detail-close" data-box>
                    Close
                  </Popover.Close>
                </div>
                <div className={styles.body}>
                  <div className={styles.text}>
                    {shown.detail.text && <Popover.Description data-part="detail-text">{shown.detail.text}</Popover.Description>}
                    {shown.detail.facts?.length ? <Facts facts={shown.detail.facts} /> : null}
                  </div>
                  {shown.detail.picture && (
                    <span className={styles.picture} data-part="detail-picture">
                      {shown.detail.picture}
                    </span>
                  )}
                </div>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </Show.Provider>
  );
}
