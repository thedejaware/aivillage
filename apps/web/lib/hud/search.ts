/** The top bar's search: who matches, and which row the arrow keys land on. */

const MAX_ROWS = 6;

export function searchVillagers<T extends { name: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  return (q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items).slice(0, MAX_ROWS);
}

/** What the list says when something is typed and nobody matches, else null. */
export function noResults(query: string, found: number): string | null {
  const q = query.trim();
  return q && found === 0 ? `No villager matches "${q}"` : null;
}

/** The row an arrow key moves to (wraps around); null = not an arrow key, or nothing to move in. */
export function moveActive(key: string, active: number, count: number): number | null {
  if (count === 0 || (key !== "ArrowDown" && key !== "ArrowUp")) return null;
  const at = Math.min(active, count - 1);
  return (at + (key === "ArrowDown" ? 1 : count - 1)) % count;
}
