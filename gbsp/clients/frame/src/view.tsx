import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { get } from "./hub";

export interface Notice {
  text: string;
  progress?: number;
  retry?: boolean;
}

// What a view reaches of the frame: its notices, and the frame's refreshes for a fetch that failed.
export interface ViewContext {
  say(key: string, text: string | null): void;
  // showing: the view still shows what it last fetched there.
  fail(key: string, error: unknown, showing: boolean): void;
  // Calls back after each refresh of the game's document; returns the way to stop.
  onRefresh(callback: () => void): () => void;
}

const quiet: ViewContext = { say() {}, fail() {}, onRefresh: () => () => {} };

export const ViewContext = createContext<ViewContext>(quiet);

// The view's sentence for there being nothing to show yet, put in the frame's notices.
export function Nothing({ children }: { children: string }) {
  const view = useContext(ViewContext);
  const key = useId();
  useLayoutEffect(() => {
    view.say(key, children);
    return () => view.say(key, null);
  }, [view, key, children]);
  return null;
}

const KEPT = 8;

// A document a view needs beside the game's own, fetched again only when its key changes, as a
// map is only when its save is saved again. While a fetch is in flight or has failed, the last
// reply for the same path stays, such as the map of the save shown before it was saved again; a
// path never fetched shows the last reply of another while it loads, and nothing once it fails. A
// failure is a notice, and the fetch is tried again at the frame's next refresh.
export function useGet<T>(path: string | null, key: string | null = path): T | undefined {
  const view = useContext(ViewContext);
  const id = useId();
  const kept = useRef(new Map<string, { key: string | null; body: T }>()).current;
  const last = useRef<T | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  const [, setDrawn] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // A refresh comes about once a second while a game is live; a retry then would cut off a fetch
  // slower than that, such as a save being read, every time, so a retry waits for the one in flight.
  const fetching = useRef(false);

  useEffect(() => {
    if (path === null || kept.get(path)?.key === key) {
      view.say(id, null);
      setFailed(null);
      return;
    }
    let gone = false;
    fetching.current = true;
    get<T>(path).then(
      (body) => {
        if (gone) return;
        fetching.current = false;
        // The oldest paths go first, so browsing many saves does not keep every one.
        kept.delete(path);
        kept.set(path, { key, body });
        if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
        view.say(id, null);
        setFailed(null);
        setDrawn((n) => n + 1);
      },
      (e) => {
        if (gone) return;
        fetching.current = false;
        view.fail(id, e, kept.has(path));
        setFailed(path);
      },
    );
    return () => {
      gone = true;
      fetching.current = false;
    };
  }, [path, key, attempt]);

  useEffect(() => (failed !== null ? view.onRefresh(() => !fetching.current && setAttempt((n) => n + 1)) : undefined), [view, failed]);
  useEffect(() => () => view.say(id, null), [view, id]);

  if (path === null) return undefined;
  const body = kept.has(path) ? kept.get(path)!.body : failed === path ? undefined : last.current;
  last.current = body ?? last.current;
  return body;
}

