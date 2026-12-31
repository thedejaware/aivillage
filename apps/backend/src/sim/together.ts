import {
  actHoldMs, findAction, isOrderActive, isTired, placeOf, resolveAction,
  type OwnerOrder, type Twin
} from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import type { NextStep, PlaceOption } from "../agent/nextStepPlanner.js";
import { dishNamed, isTiring, orderEnergy, settled, staminaOf, withDish } from "./activity.js";
import { setQueuedSteps } from "./stepQueue.js";
import { plainStory } from "./story.js";
import { claimTwins, releaseTwins } from "./twinLocks.js";

/**
 * Twins that agreed on something go and do it together. One set of rules for
 * every talk: a yes to a persuasion and a yes in a plain talk.
 */

/** What two twins agreed on in a plain talk; it starts once the talk has been read. */
export interface AgreedPlan {
  twinIds: [string, string];
  plan: NextStep[];
  /** the player's order that led to the talk: it doesn't count as a newer one */
  talkIssuedAt?: string;
  /** when the talk began, and when its last line has been read */
  startedAt: number;
  readyAt: number;
}

export interface LeaveDeps {
  db: DB;
  emitWorld: () => Promise<unknown>;
  wait?: (ms: number) => Promise<void>;
}

const SLEEP_STEP: NextStep = { zone: "home", action: "sleep", partner: null, narrative: "" };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One plan step from the AI, or null when the place or action isn't one we have. */
function toStep(raw: unknown, places: PlaceOption[]): NextStep | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const zoneRaw = str(o.zone);
  const actionRaw = str(o.action);
  const actionId = actionRaw ? findAction(actionRaw)?.id ?? null : null;
  if (actionRaw && !actionId) return null;
  const place = zoneRaw
    ? places.find((p) => same(p.zone, zoneRaw) || same(p.name, zoneRaw))
    : places.find((p) => p.actions.some((a) => a.id === actionId));
  if (!place) return null;
  const action = actionId ? place.actions.find((a) => a.id === actionId)?.id : place.actions[0]?.id;
  if (!action) return null;
  const step: NextStep = { zone: place.zone, action, partner: null, narrative: "" };
  const dish = action === "cook" ? dishNamed(str(o.dish) ?? "") : null;
  return dish ? { ...step, dish } : step;
}

/** The steps of the AI's "plan" that can really be done (at most `max`); null when there are none. */
export function parsePlan(raw: unknown, places: PlaceOption[], max: number): NextStep[] | null {
  const steps = Array.isArray(raw) ? raw.map((p) => toStep(p, places)).filter((x): x is NextStep => x !== null).slice(0, max) : [];
  return steps.length > 0 ? steps : null;
}

/** The places a plan may use, one per line, for the AI. */
export const planPlaceLines = (places: PlaceOption[]): string[] =>
  places.map((p) => `- ${p.zone} (${p.name}): ${p.actions.map((a) => a.id).join(", ")}`);

/** An automatic act order for one plan step, done with `partner`; the story names it only when it comes along now. */
function stepOrder(who: Twin, step: NextStep, partner: { name: string; comesNow: boolean }, now: Date): OwnerOrder | null {
  let res = resolveAction({ action: step.action, target: partner.name });
  if (!res.ok) res = resolveAction({ action: placeOf(step.zone)?.mainAction ?? "sit" });
  if (!res.ok) return null;
  const action = withDish(res.action, step.dish);
  return {
    ...orderEnergy(staminaOf(who, now), action, step.zone),
    kind: "act",
    auto: true,
    zone: step.zone,
    targetName: partner.name,
    label: `${action.label} with ${partner.name}`,
    issuedAt: now.toISOString(),
    holdUntil: new Date(now.getTime() + actHoldMs(action)).toISOString(),
    action: { ...action, targetName: partner.name },
    story: { text: plainStory(who.name, step.zone, action.label, partner.comesNow ? partner.name : null) }
  };
}

/** The player's own order, still going on (the walk over to the talk itself doesn't count). */
const followsPlayer = (t: Twin, now: Date) => isOrderActive(t.order, now) && !t.order!.auto && t.order!.kind !== "talk_to";

/**
 * Everyone in `members` does `planned` together. A started meal always finishes
 * and the player's own order wins (the plan waits behind it), a tired twin sleeps
 * first, and `laterId` ("after my dessert") comes when it is done with what it does
 * now. Returns who got a new order now.
 */
export async function goTogether(db: DB, members: Twin[], planned: NextStep[], now: Date, laterId?: string): Promise<Set<string>> {
  const repo = new DrizzleTwinRepository(db);
  const moved = new Set<string>();
  const waits = (m: Twin) =>
    m.id === laterId || followsPlayer(m, now) || (isOrderActive(m.order, now) && m.order!.action?.id === "cook");
  const sleepsFirst = (m: Twin) => isTired(staminaOf(m, now)) && isTiring(findAction(planned[0].action) ?? null, planned[0].zone);
  for (const m of members) {
    const partner = members.find((x) => x.id !== m.id)!;
    const plan = planned.map((s) => ({ ...s, partner: partner.name, narrative: s.narrative || `${m.name} goes with ${partner.name}.` }));
    if (waits(m)) {
      setQueuedSteps(m.id, plan);
      continue;
    }
    if (sleepsFirst(m)) {
      setQueuedSteps(m.id, [SLEEP_STEP, ...plan]);
      continue;
    }
    const next = stepOrder(m, plan[0], { name: partner.name, comesNow: !waits(partner) && !sleepsFirst(partner) }, now);
    if (!next) continue;
    const { order } = m;
    await repo.save({ ...settled(m, now), locationZone: plan[0].zone, order: { ...next, ...(order?.kind === "talk_to" && order.next ? { next: order.next } : {}) } });
    moved.add(m.id);
    setQueuedSteps(m.id, plan.slice(1));
  }
  return moved;
}

/**
 * A plain talk ended with a clear yes: once its last line has been read,
 * both go. Held until then, so no loop sends one of them somewhere else. Whatever
 * the player decided meanwhile (an order, a yes on the invitation card) wins: then nobody goes.
 */
export async function leaveTogether(agreed: AgreedPlan, deps: LeaveDeps): Promise<boolean> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  claimTwins(agreed.twinIds);
  try {
    await wait(Math.max(0, agreed.readyAt - Date.now()));
    const now = new Date();
    const all = await new DrizzleTwinRepository(deps.db).listAll();
    const members = agreed.twinIds.flatMap((id) => all.find((t) => t.id === id) ?? []);
    const newer = (t: Twin) => isOrderActive(t.order, now) && t.order!.issuedAt !== agreed.talkIssuedAt &&
      (!t.order!.auto || Date.parse(t.order!.issuedAt) > agreed.startedAt);
    if (members.length < 2 || members.some(newer)) return false;
    await goTogether(deps.db, members, agreed.plan, now);
    await deps.emitWorld();
    return true;
  } finally {
    releaseTwins(agreed.twinIds);
  }
}
