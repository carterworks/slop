import { useSyncExternalStore } from "react";

// The URL's fragment holds what a person picked on the page, such as the save and a kind of
// marker, so a reload or a shared link opens on the same thing.
const params = () => new URLSearchParams(location.hash.slice(1));

export const param = (name: string) => params().get(name);

export function setParams(values: Record<string, string | null>, keep = true) {
  const next = keep ? params() : new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  const hash = next.size ? `#${next}` : "";
  if (hash === location.hash) return;
  history.replaceState(null, "", hash || location.pathname + location.search);
  // replaceState fires no hashchange, and the page draws from the fragment.
  dispatchEvent(new HashChangeEvent("hashchange"));
}

const subscribe = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};

export const useHash = () => useSyncExternalStore(subscribe, () => location.hash);
