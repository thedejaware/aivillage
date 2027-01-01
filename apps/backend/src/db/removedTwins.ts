/**
 * Twins that were deleted while this server runs. An AI answer that was on its
 * way still saves its twin when it lands, and saving inserts a missing row:
 * without this list a deleted twin would come back. In-memory: one backend
 * process, and ids are never used again.
 */
const removed = new Set<string>();

export function markRemoved(ids: string[]): void {
  for (const id of ids) removed.add(id);
}

/** The removal failed: they are still here. */
export function unmarkRemoved(ids: string[]): void {
  for (const id of ids) removed.delete(id);
}

export function isRemoved(id: string): boolean {
  return removed.has(id);
}
