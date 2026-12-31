/**
 * Twins some loop is deciding for right now (a drama beat, the next-step loop,
 * a live talk). Each loop skips twins another one holds, so their slow AI calls
 * can't overwrite each other's results. Holders are counted: a twin stays held
 * until every holder lets go. In-memory: one backend process.
 */
const claimed = new Map<string, number>();

export function claimTwins(ids: string[]): void {
  for (const id of ids) claimed.set(id, (claimed.get(id) ?? 0) + 1);
}

export function releaseTwins(ids: string[]): void {
  for (const id of ids) {
    const n = (claimed.get(id) ?? 0) - 1;
    if (n > 0) claimed.set(id, n);
    else claimed.delete(id);
  }
}

export function isClaimed(id: string): boolean {
  return claimed.has(id);
}
