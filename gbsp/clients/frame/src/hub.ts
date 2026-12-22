export class HubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class Building extends Error {
  constructor(readonly progress: number) {
    super("building");
  }
}

export class Unreachable extends Error {}

export interface Doc<T> {
  body: T;
  // When the hub last saw the state file change, on this device's clock; absent until it is first written.
  modified?: string;
  // The player chose, in the hub's config, to keep this game to what it writes itself.
  savesOnly: boolean;
}

// A reply that never comes would hold up every refresh after it, so one slower than this is the hub
// not answering; a document the hub is still making is a 202, not a wait.
const TIMEOUT = 10_000;

export async function load<T>(path: string): Promise<Doc<T>> {
  const unreachable = () => {
    throw new Unreachable("the hub cannot be reached");
  };
  const signal = AbortSignal.timeout(TIMEOUT);
  const res = await fetch(path, { cache: "no-store", signal }).catch(unreachable);
  const text = await res.text().catch(unreachable);
  const body = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (res.status === 202 && body?.building) throw new Building(Number(body.progress) || 0);
  if (!res.ok) throw new HubError(body?.error ?? res.statusText, res.status);
  const modified = res.headers.get("Last-Modified");
  const date = res.headers.get("Date");
  // Both headers come from the hub's clock, so a phone whose clock is off still gets the right age.
  const age = modified ? (date ? Date.parse(date) : Date.now()) - Date.parse(modified) : 0;
  return { body, modified: modified ? new Date(Date.now() - Math.max(0, age)).toISOString() : undefined, savesOnly: res.headers.get("GBSP-Tier") === "saves" };
}

// Several documents as one reply, each read on its own, so one that is being built or cannot be
// read holds back none of the others: the body holds each body under its name, one that failed
// keeps what it last gave and is left out until it first gives something, the age is the newest
// among them, and the saves tier is as the replies say. With `only`, just those are fetched
// and the rest are kept from `last`.
export async function loadAll<T>(paths: string[], last?: Doc<T>, only?: ReadonlySet<string>): Promise<{ doc: Doc<T>; failed: Map<string, unknown> }> {
  const fetched = only ? paths.filter((path) => only.has(path)) : paths;
  const settled = await Promise.allSettled(fetched.map((path) => load<unknown>(path)));
  const got = new Map<string, Doc<unknown>>();
  const failed = new Map<string, unknown>();
  settled.forEach((s, i) => (s.status === "fulfilled" ? got.set(fetched[i]!, s.value) : failed.set(fetched[i]!, s.reason)));
  const kept = last?.body as Record<string, unknown> | undefined;
  const keptAges = last && ages.get(last);
  const body: Record<string, unknown> = {};
  // Each document's own age, so one fetched again replaces its age rather than adding to the others'.
  const each: Record<string, string | undefined> = {};
  for (const path of paths) {
    const doc = got.get(path);
    if (doc) [body[path], each[path]] = [doc.body, doc.modified];
    else if (kept && path in kept) [body[path], each[path]] = [kept[path], keptAges?.[path]];
  }
  const modified = Object.values(each).filter((m) => m !== undefined).sort().at(-1);
  // The hub marks every reply alike, so any document that answered says whether the tier is kept to saves.
  const savesOnly = got.size ? [...got.values()].some((d) => d.savesOnly) : !!last?.savesOnly;
  const doc = { body: body as T, modified, savesOnly };
  ages.set(doc, each);
  return { doc, failed };
}

const ages = new WeakMap<object, Record<string, string | undefined>>();

export const get = async <T>(path: string) => (await load<T>(path)).body;

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

export function explain(e: unknown, game: string): string {
  if (e instanceof HubError && e.status === 503) return `The hub cannot read ${game} right now: ${sentence(e.message)}`;
  if (e instanceof HubError && e.status === 404) return sentence(e.message.charAt(0).toUpperCase() + e.message.slice(1));
  if (e instanceof HubError) return `The hub says: ${sentence(e.message)}`;
  if (e instanceof Unreachable) return "Cannot reach the hub. Check that it is running and that you are on the same network.";
  console.error(e);
  return `This page could not show what the hub sent for ${game}, which is a fault in the page, not the game.`;
}
