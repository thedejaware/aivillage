import type { InvitationView } from "@aivillage/shared";

/** Pure helpers for the invitation card ("Join?" / "Needs your decision"). */

/** Whole seconds until the twin decides by itself (a part second counts as one); never below 0. */
export function secondsLeft(inv: InvitationView, now: Date): number {
  const ms = Date.parse(inv.decideAt) - now.getTime();
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

/** "Your twin decides in 1:12" */
export function countdownText(s: number): string {
  const sec = Math.max(0, Math.floor(s));
  return `Your twin decides in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** What the card says once it is decided: your answer, or your twin's own line. "" while open. */
export function decidedText(inv: InvitationView): string {
  const d = inv.decided;
  if (!d) return "";
  if (d.by === "twin") return d.text;
  if (d.answer === "yes" || d.answer === "no") {
    const said = `You said ${d.answer}`;
    // the server adds what the answer did ("Sena left the village"); a bare "Yes"/"No" adds nothing
    const result = d.text.trim();
    return result && !/^(yes|no)$/i.test(result) ? `${said} · ${result}` : said;
  }
  return `You answered: ${d.text}`;
}
