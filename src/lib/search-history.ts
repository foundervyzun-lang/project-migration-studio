/** Persistent "Recent Searches" kept on this device; newest first, no duplicates. */
export const SEARCH_HISTORY_KEY = "vyzun-recent-searches";
export const SEARCH_HISTORY_MAX = 20;

export function addSearch(list: string[], term: string): string[] {
  const t = term.trim().slice(0, 40);
  if (!t) return list;
  return [t, ...list.filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, SEARCH_HISTORY_MAX);
}

export function readSearches(storage: Pick<Storage, "getItem"> | undefined): string[] {
  try {
    const raw = storage?.getItem(SEARCH_HISTORY_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, SEARCH_HISTORY_MAX) : [];
  } catch { return []; }
}

export function writeSearches(storage: Pick<Storage, "setItem"> | undefined, list: string[]) {
  try { storage?.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}
