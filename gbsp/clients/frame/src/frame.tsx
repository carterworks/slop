import "./base.css";
import { Collapsible } from "@base-ui/react/collapsible";
import { Select } from "@base-ui/react/select";
import { Tabs } from "@base-ui/react/tabs";
import { Component, createContext, memo, useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode, type RefObject } from "react";
import styles from "./frame.module.css";
import { setParams, param, useHash } from "./hash";
import { Building, explain, load, loadAll, Unreachable, type Doc } from "./hub";
import { ago } from "./time";
import { ViewContext, type Notice } from "./view";
import { VIEWS } from "./views";

export interface Save {
  id: string;
  // How the status element names it, such as "slot 2".
  name: string;
  // When it was saved, for "saved 3 hours ago".
  time?: string;
  // The game's own words for when it was saved, shown as written.
  stamp?: string;
  // Its row in the list of saves; the name and when it was saved if left out.
  row?: ReactNode;
  // The row's name for a screen reader, when the row is pictures.
  label?: string;
}

export interface Now<R> {
  reply: R;
  doc: Doc<R>;
  save: Save | undefined;
}

export interface View<R> {
  // The view's name from the glossary's "Views", such as "Map", or a word added there for it.
  name: string;
  // Fills the screen, under a floating status card; a map does unless it says otherwise.
  fills?: boolean;
  // Draws the view from the game's document; it says there is nothing to show yet with <Nothing>.
  show: ComponentType<Now<R>>;
}

export interface Game<R> {
  // The game plugin's id, which keys what the device remembers.
  id: string;
  name: string;
  // The document polled for the state the status element and every view start from. Several names
  // are fetched together, and the reply holds each body under its name.
  document: string | string[];
  // Milliseconds between fetches of the document; 10 seconds if left out.
  poll?: number;
  // The game has state files, so the hub announces their changes on `events`.
  events?: boolean;
  // The saves the player can choose between, and the id of the one the game wrote last, which is
  // shown until the player chooses another.
  saves?(reply: R, doc: Doc<R>): { saves: Save[]; last?: string };
  // The game has a live tier: whether the page is on it, and the offer when it is not.
  live?: { on(reply: R, doc: Doc<R>): boolean; offer: string; how: ReactNode };
  // One or two facts a player glances at while playing, such as a tracked objective and how far
  // it is, shown in the status element in both its shapes. It is drawn again each second from the
  // newest reply, so what depends on the age of the state changes as the age does.
  summary?(reply: R, save: Save | undefined, doc: Doc<R>): ReactNode;
  views: View<R>[];
}

const BUILDING_POLL = 2000;
// The hub's stream says something at least every 5 seconds, a ping when nothing else; a game's
// live window can be as short as 5 seconds, so a dead stream must be found well within it.
const STREAM_QUIET = 7_000;
const MOTION = "(prefers-reduced-motion: reduce)";
const HUB = "hub";

const rank = (name: string) => {
  const known = VIEWS.findIndex((v) => v.toLowerCase() === name.toLowerCase());
  return name.toLowerCase() === "links" ? Infinity : known < 0 ? VIEWS.length : known;
};
const slug = (word: string) => word.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function store(key: string, value?: string) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {}
  return null;
}

// One clock for everything that says how old the state is, so they change together each second.
const ticking = new Set<() => void>();
let clock: ReturnType<typeof setInterval> | undefined;
const second = {
  subscribe(changed: () => void) {
    ticking.add(changed);
    clock ??= setInterval(() => ticking.forEach((tick) => tick()), 1000);
    return () => {
      ticking.delete(changed);
      if (ticking.size) return;
      clearInterval(clock);
      clock = undefined;
    };
  },
  now: () => Math.floor(Date.now() / 1000),
};
const useSecond = () => useSyncExternalStore(second.subscribe, second.now);

const Latest = createContext<{ current: Doc<unknown> | null }>({ current: null });

// The newest reply, drawn again each second: a reply the same as the last draws nothing, but the
// state it holds still ages, as a live position does once the game stops writing it.
export function useLatest<R>(): Doc<R> {
  useSecond();
  return useContext(Latest).current as Doc<R>;
}

// A reply the same as the last keeps the same object, so nothing that draws from it draws again:
// focus, a screen reader's place and a view's own fetch are left alone.
function useDocument<R>(game: Game<R>, report: (key: string, e: unknown, showing?: boolean) => boolean, clear: (key: string) => void) {
  const poll = game.poll ?? 10_000;
  const [doc, setDoc] = useState<Doc<R> | null>(null);
  // The newest reply, whose age moves on even when its body is the same as the last.
  const latest = useRef<Doc<R> | null>(null);
  const listeners = useRef(new Set<() => void>()).current;
  const loop = useRef({ fetching: null as Promise<void> | null, want: null as Set<string> | "all" | null, timer: 0 as ReturnType<typeof setTimeout> | 0, key: "", building: new Set<string>(), stopped: false });

  const schedule = useCallback((ms: number) => {
    clearTimeout(loop.current.timer || undefined);
    if (loop.current.stopped) return;
    loop.current.timer = setTimeout(() => document.visibilityState === "visible" && void refresh(), ms);
  }, []);

  // Each document named with what went wrong reading it, or null. With several, a reply holds what
  // was read, and leaves out one the hub said it cannot give; one the hub did not answer at all, as
  // when a request was lost, holds the reply back until it first answers, so a game can count on
  // its state files, which the hub always answers.
  const read = async (want: Set<string> | "all"): Promise<{ next: Doc<R> | null; outcome: Map<string, unknown> }> => {
    if (typeof game.document === "string") {
      try {
        return { next: await load<R>(game.document), outcome: new Map([[game.document, null]]) };
      } catch (e) {
        return { next: null, outcome: new Map([[game.document, e]]) };
      }
    }
    const { doc, failed } = await loadAll<R>(game.document, latest.current ?? undefined, want === "all" ? undefined : want);
    const outcome = new Map((want === "all" ? game.document : [...want]).map((name) => [name, failed.get(name) ?? null]));
    const body = doc.body as object;
    const unanswered = [...failed].some(([name, e]) => e instanceof Unreachable && !(name in body));
    return { next: Object.keys(body).length && !unanswered ? doc : null, outcome };
  };

  // Announcements and timers arrive while a fetch is in flight; two at once could apply an older
  // reply after a newer one, so a burst is folded into one more fetch. An announcement names the
  // state file that changed, so of several documents only that one is fetched again, and the poll
  // that fetches them all keeps its own time.
  const refresh = useCallback((announced?: string): Promise<void> => {
    const l = loop.current;
    const one = announced !== undefined && Array.isArray(game.document) && game.document.includes(announced) && latest.current !== null;
    l.want = one && l.want !== "all" ? new Set([...(l.want ?? []), announced]) : "all";
    if (l.fetching) return l.fetching;
    l.fetching = (async () => {
      let all = false;
      try {
        while (l.want) {
          const want = l.want;
          l.want = null;
          all ||= want === "all";
          const { next, outcome } = await read(want);
          if (next) {
            const key = JSON.stringify([next.body, next.savesOnly]);
            latest.current = next;
            if (key !== l.key) {
              l.key = key;
              setDoc(next);
            }
          }
          // By name, so a pass that fetched only another document leaves one being built still asked for soon.
          for (const [name, e] of outcome) {
            if (e === null) clear(`${HUB}:${name}`);
            const building = e !== null && report(`${HUB}:${name}`, e, typeof game.document === "string" ? undefined : !!next && name in (next.body as object));
            if (building) l.building.add(name);
            else l.building.delete(name);
          }
          for (const listener of listeners) listener();
        }
      } finally {
        l.fetching = null;
        if (all || l.building.size) schedule(l.building.size ? BUILDING_POLL : poll);
      }
    })();
    return l.fetching;
  }, []);

  useEffect(() => {
    const visible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", visible);
    // The poll keeps going under the stream, and a stream that dies without the browser noticing,
    // as when a phone changes network, is opened again once it has been quiet for too long.
    let events: EventSource | null = null;
    let heard = 0;
    const listen = () => {
      events?.close();
      events = new EventSource("events");
      heard = Date.now();
      const hear = () => (heard = Date.now());
      events.addEventListener("open", hear);
      events.addEventListener("ping", hear);
      events.addEventListener("message", (e) => {
        hear();
        void refresh(e.data);
      });
    };
    const watchdog = game.events && setInterval(() => {
      if (document.visibilityState !== "visible" || Date.now() - heard < STREAM_QUIET) return;
      listen();
      void refresh();
    }, 1000);
    // A page kept in the back-forward cache is not torn down, so its stream is closed as the page is
    // left, or six such pages would use up the browser's connections to the hub, and the next would
// wait half a minute, not even answering DevTools.
    const leave = () => events?.close();
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted || !game.events) return;
      listen();
      void refresh();
    };
    addEventListener("pagehide", leave);
    addEventListener("pageshow", back);
    if (game.events) listen();
    void refresh();
    return () => {
      document.removeEventListener("visibilitychange", visible);
      removeEventListener("pagehide", leave);
      removeEventListener("pageshow", back);
      clearInterval(watchdog || undefined);
      events?.close();
      loop.current.stopped = true;
      clearTimeout(loop.current.timer || undefined);
    };
  }, []);

  const onRefresh = useCallback((callback: () => void) => {
    listeners.add(callback);
    return () => void listeners.delete(callback);
  }, []);

  return { doc, latest, refresh, onRefresh, soon: () => schedule(BUILDING_POLL) };
}

export function Frame<R>(game: Game<R>) {
  const poll = game.poll ?? 10_000;
  const views = useMemo(() => game.views.toSorted((a, b) => rank(a.name) - rank(b.name)), [game.views]);
  const fills = (v: View<R>) => v.fills ?? v.name.toLowerCase() === "map";
  const viewKey = `gbsp:${game.id}:view`;

  const [notices, setNotices] = useState<ReadonlyMap<string, Notice>>(new Map());
  const notice = useCallback((key: string, value: Notice | null) => {
    setNotices((was) => {
      if (!value && !was.has(key)) return was;
      if (value && JSON.stringify(was.get(key)) === JSON.stringify(value)) return was;
      const next = new Map(was);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }, []);
  const hasDoc = useRef(false);
  // Returns whether the hub is still building the document, so it is asked again soon.
  const report = useCallback((key: string, e: unknown, showing = hasDoc.current) => {
    if (e instanceof Building) {
      notice(key, { text: `The hub is reading ${game.name}'s files, just this once.`, progress: e.progress });
      return true;
    }
    const seconds = poll / 1000;
    const next = showing ? `Showing the last result; checking again every ${seconds} seconds.` : `Checking again every ${seconds} seconds.`;
    notice(key, { text: `${explain(e, game.name)} ${next}`, retry: true });
    return false;
  }, []);

  const clear = useCallback((key: string) => notice(key, null), []);
  const { doc, latest, refresh, onRefresh, soon } = useDocument(game, report, clear);
  hasDoc.current = !!doc;
  useHash();
  const chosen = param("save");

  const [current, setCurrent] = useState(() => Math.max(0, views.findIndex((v) => slug(v.name) === store(viewKey))));
  const [visited, setVisited] = useState(() => new Set([current]));
  const scrolls = useRef(new Map<number, number>()).current;
  const select = (i: number) => {
    if (i === current) return;
    scrolls.set(current, scrollY);
    setCurrent(i);
    setVisited((was) => (was.has(i) ? was : new Set(was).add(i)));
  };
  const shape = fills(views[current]!) ? "card" : "line";
  useLayoutEffect(() => {
    scrollTo(0, scrolls.get(current) ?? 0);
    store(viewKey, slug(views[current]!.name));
    document.querySelector(`#tab-${slug(views[current]!.name)}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);

  // A fault in the game's own code is a notice that says so, rather than a blank page.
  const { saves, save, fault } = useMemo(() => {
    try {
      const { saves, last } = (doc && game.saves?.(doc.body, doc)) || { saves: [] };
      return { saves, save: saves.find((s) => s.id === chosen) ?? saves.find((s) => s.id === last) ?? saves[0], fault: null };
    } catch (fault) {
      return { saves: [], save: undefined, fault };
    }
  }, [doc, chosen]);
  useEffect(() => {
    if (fault) report("client", fault);
    else notice("client", null);
  }, [fault]);

  const now = useMemo(() => (doc ? { reply: doc.body, doc, save } : null), [doc, save]);

  // Hidden views keep what they last drew and are not drawn again until they are shown.
  const viewContexts = useMemo(
    () =>
      views.map((v): ViewContext => ({
        say: (key, text) => notice(`${v.name}\0${key}`, text === null ? null : { text }),
        fail: (key, e, showing) => report(`${v.name}\0${key}`, e, showing) && soon(),
        onRefresh,
      })),
    [views],
  );
  const frozen = useRef(new Map<number, Now<R>>()).current;
  if (now) frozen.set(current, now);

  // Several documents the hub cannot reach say so once.
  const shown = [...notices].filter(([key]) => !key.includes("\0") || key.startsWith(`${views[current]!.name}\0`)).filter(([, n], i, all) => all.findIndex(([, m]) => m.text === n.text) === i);

  return (
    <Latest.Provider value={latest}>
      <Tabs.Root className={styles.frame} value={slug(views[current]!.name)} onValueChange={(value) => select(views.findIndex((v) => slug(v.name) === value))}>
        <header className={styles.head} data-part="head">
          <Guard
            now={doc}
            report={(e) => report("status", e)}
            clear={() => clear("status")}
            fallback={
              <h1 className={styles.name} data-part="name">
                {game.name}
              </h1>
            }
          >
            <Status game={game} doc={doc} saves={saves} save={save} shape={shape} />
          </Guard>
          <Tabs.List className={styles.tabs} data-part="tabs" aria-label="Views" activateOnFocus hidden={views.length < 2}>
            {views.map((v) => (
              <Tabs.Tab key={v.name} value={slug(v.name)} id={`tab-${slug(v.name)}`} className={styles.tab} data-part="tab" data-box>
                {v.name}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <Notices shown={shown} refresh={refresh} />
        </header>
        <main data-part="views">
          {views.map((v, i) => (
            // Hidden at once: Base UI hides the panel it leaves only after a frame in which both show.
            <Tabs.Panel key={v.name} value={slug(v.name)} keepMounted hidden={i !== current} className={styles.view} data-part="view" data-fills={fills(v) || undefined}>
              {visited.has(i) && frozen.has(i) && (
                <ViewContext.Provider value={viewContexts[i]!}>
                  <Shown show={v.show} now={frozen.get(i)!} name={v.name} report={report} clear={clear} />
                </ViewContext.Provider>
              )}
            </Tabs.Panel>
          ))}
        </main>
      </Tabs.Root>
    </Latest.Provider>
  );
}

function Status<R>({ game, doc, saves, save, shape }: { game: Game<R>; doc: Doc<R> | null; saves: Save[]; save: Save | undefined; shape: "card" | "line" }) {
  const status = useRef<HTMLDivElement>(null);
  const outline = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);

  // Only the outline changes shape: it is out of the flow, so its width moves nothing.
  const place = useCallback((animate: boolean) => {
    const [s, o, b] = [status.current, outline.current, body.current];
    // A resize can be delivered after the status element has gone, as when a fault replaces it.
    if (!s || !o || !b) return;
    const from = o.offsetWidth;
    const to = s.dataset.shape === "card" ? b.offsetLeft * 2 + b.offsetWidth : s.clientWidth;
    o.style.width = `${to}px`;
    if (animate && from && from !== to && !matchMedia(MOTION).matches) {
      o.animate({ width: [`${from}px`, `${to}px`] }, { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" });
    }
  }, []);
  const placed = useRef<string | null>(null);
  useLayoutEffect(() => {
    document.documentElement.dataset.frameShape = shape;
    place(placed.current !== null && placed.current !== shape);
    placed.current = shape;
  }, [shape]);
  useEffect(() => {
    const head = status.current!.parentElement!;
    const observer = new ResizeObserver(() => place(false));
    observer.observe(body.current!);
    observer.observe(status.current!);
    const height = new ResizeObserver(() => document.documentElement.style.setProperty("--frame-head", `${head.offsetHeight}px`));
    height.observe(head);
    return () => {
      observer.disconnect();
      height.disconnect();
    };
  }, []);

  return (
    <div ref={status} className={styles.status} data-part="status" data-shape={shape}>
      <div ref={outline} className={styles.outline} data-part="status-outline" data-box />
      <div ref={body} className={styles.body} data-part="status-body">
        <div className={styles.line} data-part="status-line">
          <h1 className={styles.name} data-part="name">
            {game.name}
          </h1>
          {saves.length > 1 ? <Saves saves={saves} save={save!} under={outline} /> : save && <span data-part="save-name">{save.name}</span>}
          {doc && <Age game={game} save={save} />}
        </div>
        {doc && game.summary && <Summary summary={game.summary} save={save} />}
        {doc && game.live && <Offer live={game.live} />}
      </div>
    </div>
  );
}

function Summary<R>({ summary, save }: { summary: NonNullable<Game<R>["summary"]>; save: Save | undefined }) {
  const doc = useLatest<R>();
  const shown = summary(doc.body, save, doc);
  const empty = Array.isArray(shown) ? shown.length === 0 : shown === null || shown === undefined || shown === false;
  return empty ? null : (
    <p className={styles.summary} data-part="summary">
      {shown}
    </p>
  );
}

// On the live tier the age stays "just now" while it is under a minute, so its width does not
// change every second.
function Age<R>({ game, save }: { game: Game<R>; save: Save | undefined }) {
  const doc = useLatest<R>();
  const on = game.live?.on(doc.body, doc) ?? false;
  const time = on ? doc.modified : save?.time;
  const words = time && (on && Date.now() - Date.parse(time) < 60e3 ? "updated just now" : `${on ? "updated" : "saved"} ${ago(time)}`);
  const age = [save?.stamp, words].filter(Boolean).join(", ");
  return (
    <>
      {age && (
        <span className={styles.muted} data-part="age">
          {age}
        </span>
      )}
      <span className={styles.tier} data-part="tier" data-tier={on ? "live" : "saves"}>
        {on ? "Live" : "Last save"}
      </span>
    </>
  );
}

// In the same words in every game, and "just now" for its first minute, as the age is.
function stopped(modified: string) {
  return Date.now() - Date.parse(modified) < 60e3 ? "Live stopped just now" : `Live stopped ${ago(modified)}`;
}

function Offer<R>({ live }: { live: NonNullable<Game<R>["live"]> }) {
  const doc = useLatest<R>();
  const on = live.on(doc.body, doc);
  // Offered only while no state file has ever been written: one that has been is the adapter
  // installed and the game closed. Hidden rather than gone, so an offer the player opened stays open.
  return (
    <>
      <Collapsible.Root className={styles.offer} data-part="offer" hidden={on || doc.savesOnly || doc.modified !== undefined}>
        <Collapsible.Trigger className={styles.offerTrigger} data-part="offer-trigger">
          {live.offer}
        </Collapsible.Trigger>
        <Collapsible.Panel className={styles.offerPanel} data-part="offer-panel">
          {live.how}
        </Collapsible.Panel>
      </Collapsible.Root>
      {!on && !doc.savesOnly && doc.modified && (
        <p className={styles.muted} data-part="stopped">
          {stopped(doc.modified)}
        </p>
      )}
    </>
  );
}

// The list opens under the status element's box, as wide as it, so it covers the tabs rather than
// what the status element says.
function Saves({ saves, save, under }: { saves: Save[]; save: Save; under: RefObject<HTMLDivElement | null> }) {
  return (
    <Select.Root value={save.id} onValueChange={(id) => id !== null && setParams({ save: String(id) }, false)} modal={false}>
      <Select.Trigger className={styles.save} data-part="save" data-box aria-label={`${save.name}: choose another save`}>
        {save.name}
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className={styles.positioner} anchor={under} alignItemWithTrigger={false} side="bottom" align="start" sideOffset={6} collisionPadding={8}>
          <Select.Popup className={styles.saves} data-part="saves" data-box>
            <Select.List className={styles.savesList} aria-label="Saves">
              {saves.map((s) => (
                <Select.Item key={s.id} value={s.id} label={s.name} className={styles.saveRow} data-part="save-row" data-save={s.id} data-box aria-label={s.label}>
                  {s.row ?? (
                    <>
                      {s.name}
                      {s.stamp && <span className={styles.muted}>{s.stamp}</span>}
                    </>
                  )}
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

function Notices({ shown, refresh }: { shown: [string, Notice][]; refresh: () => void }) {
  const notices = shown.map(([, n]) => n);
  const building = notices.find((n) => n.progress !== undefined);
  return (
    <>
      {/* The live region holds only sentences, so a progress bar moving is not read out each time. */}
      <div className={styles.notices} data-part="notices" role="status">
        {shown.map(([key, n]) => (
          <p key={key} className={styles.notice} data-part="notice" data-problem={n.retry || undefined} data-box>
            {n.text}
          </p>
        ))}
      </div>
      {building && <progress className={styles.progress} data-part="progress" aria-label="Progress" value={building.progress} />}
      {notices.some((n) => n.retry) && (
        <button type="button" className={styles.check} data-part="check" data-box onClick={() => void refresh()}>
          Check now
        </button>
      )}
    </>
  );
}

// A fault in the game's own code is a notice that says so, and what threw is drawn again at the next change.
class Guard extends Component<{ children: ReactNode; fallback?: ReactNode; report(e: unknown): void; clear(): void; now: unknown }, { failed: unknown }> {
  override state = { failed: null as unknown };
  static getDerivedStateFromError(failed: unknown) {
    return { failed };
  }
  // Reported each time a failure begins, not in componentDidCatch: the retry after a change first
  // commits an update that clears the notice, and only then fails again.
  override componentDidUpdate(previous: { now: unknown }, was: { failed: unknown }) {
    if (this.state.failed && !was.failed) this.props.report(this.state.failed);
    else if (this.state.failed && previous.now !== this.props.now) this.setState({ failed: null });
    else if (!this.state.failed) this.props.clear();
  }
  override render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

const Shown = memo(function Shown<R>({ show: Show, now, name, report, clear }: Shown<R>) {
  return (
    <Guard now={now} report={(e) => report(`${name}\0fault`, e)} clear={() => clear(`${name}\0fault`)}>
      <Show {...now} />
    </Guard>
  );
}) as <R>(props: Shown<R>) => ReactNode;

interface Shown<R> {
  show: ComponentType<Now<R>>;
  now: Now<R>;
  name: string;
  report(key: string, e: unknown): boolean;
  clear(key: string): void;
}
