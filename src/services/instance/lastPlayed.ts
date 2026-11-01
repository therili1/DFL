// When each instance was last launched (ms since epoch), kept in
// localStorage so Home can offer "continue playing" and sort by recency.
const KEY = "dfl.lastPlayed.v1";

export function getLastPlayed(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function recordLastPlayed(name: string) {
  try {
    const all = getLastPlayed();
    all[name] = Date.now();
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* ignore */ }
}

export function moveLastPlayed(oldName: string, newName: string) {
  try {
    const all = getLastPlayed();
    if (all[oldName]) { all[newName] = all[oldName]; delete all[oldName]; localStorage.setItem(KEY, JSON.stringify(all)); }
  } catch { /* ignore */ }
}
