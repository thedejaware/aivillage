import { ZONE_DISPLAY, placeOf, type OwnerOrder } from "@aivillage/shared";

/**
 * Recent Life tells what really happened. An activity carries its story
 * (`order.story`); it is told when the order ends, as it ended (db/storyWriter.ts).
 */

export type Ending = "done" | "left early" | "never came";

const placeName = (zone: string) => (ZONE_DISPLAY[zone] ?? zone).toLowerCase();
/** "sleep at home" → "sleep": the sentence names the place already. */
const doing = (label: string) => label.replace(/\s+(?:at|in|by) (?:home|the \S+)$/i, "");
const labelOf = (o: Pick<OwnerOrder, "action" | "label">) => o.action?.label ?? o.label;

/** "Memo went to the pool to swim with Sena." */
export function plainStory(name: string, zone: string, label: string, partner: string | null = null): string {
  return `${name} went to ${placeName(zone)} to ${doing(label)}${partner ? ` with ${partner}` : ""}.`;
}

/** Words about the hour or the light. */
const TIME_WORDS = /\b(?:sun|sunny|sunlight|sunlit|sunshine|sunrise|sunset|daylight|dawn|dusk|morning|noon|midday|afternoon|evening|tonight|night|midnight|moon|moonlight|moonlit|starlight|starry|starlit|dark|darkness|twilight|lamps?|lamplight|lamplit|lanterns?)\b/i;

/**
 * The AI wrote its story before anything happened: one that names a villager who isn't part of it,
 * or tells the light (it happens hours of village time later), can't be told.
 */
export function storyOr(plain: string, narrative: string, others: string[], partner: string | null): string {
  const text = narrative.trim();
  const named = (n: string) => new RegExp(`\\b${n.split(" ")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
  return text && !TIME_WORDS.test(text) && !others.some((n) => n !== partner && named(n)) ? text : plain;
}

/** How an activity went, when its order is over at `at`. */
export function endingOf(o: OwnerOrder, at: Date): Ending {
  if (!o.arrivedAt) return "never came";
  if (at.getTime() >= Date.parse(o.holdUntil)) return "done";
  if (o.action && !placeOf(o.action.place)) return "done"; // a hug happens on arrival
  // sleeping and cooking end when the order does; the rest once it took its time
  const fixedLength = o.zone !== "home" && o.zone !== "kitchen";
  return fixedLength && o.action && at.getTime() - Date.parse(o.arrivedAt) >= (o.action.seconds * 1000) / (o.pace ?? 1) ? "done" : "left early";
}

/** What `name` remembers of it; null when nothing happened. */
export function toldStory(name: string, o: OwnerOrder, ending: Ending): string | null {
  if (ending === "never came") return null;
  if (ending === "done") return o.story?.text ?? null;
  return `${name} started to ${doing(labelOf(o))}${o.targetName ? ` with ${o.targetName}` : ""} at ${placeName(o.zone)}, but left early.`;
}

/** The story of the one who stayed, when `partner` didn't. */
export function storyWithout(name: string, o: OwnerOrder, partner: string, ending: Exclude<Ending, "done">): string {
  return `${plainStory(name, o.zone, labelOf(o), partner).slice(0, -1)}, who ${ending}.`;
}
