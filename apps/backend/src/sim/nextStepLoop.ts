import { randomUUID } from "node:crypto";
import {
  NEXT_STEP_CAP, actHoldMs, consentGiven, findAction, isMainTwin, isOrderActive, isTired, placeOf, resolveAction,
  type Chattiness, type LlmClient, type OwnerOrder, type Relationship, type Twin
} from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { getDb } from "../db/appDb.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import {
  nextStepContext, planNextSteps, restStep, ruleNextStep, type NextStep
} from "../agent/nextStepPlanner.js";
import { OWNER_FACT_KIND } from "../chat/twinChat.js";
import { executeCommand } from "../chat/executeCommand.js";
import { talkOf, type PendingTalk } from "./orderedTalk.js";
import { isTiring, orderEnergy, settled, staminaOf, withDish } from "./activity.js";
import { plainStory, storyOr } from "./story.js";
import { claimTwins, isClaimed, releaseTwins } from "./twinLocks.js";
import { loadFamily } from "../db/familyRepository.js";
import { clearQueuedSteps, queuedSteps, queuedTwinIds, setQueuedSteps } from "./stepQueue.js";

/**
 * O13 in "to-do list" mode: when a twin finishes an activity it takes the next
 * step from its plan; only when the plan is empty does a new one get written —
 * by the AI for the player's own twin (PLAN_STEPS activities per call), by the
 * rules for every other twin ("my twin first"). Planning calls are capped per rolling minute
 * by chattiness; twins waiting for a slot loiter where they are. Nothing runs
 * while nobody watches — energy stays frozen.
 */

const TICK_MS = 5_000;
const WINDOW_MS = 60_000;

export interface NextStepLoopOptions {
  emitWorld: () => unknown;
  /** is any browser showing the village right now? */
  isWatched: () => boolean;
  /** the player's AI, or null when none is set up (rules only) */
  getLlm: () => Promise<LlmClient | null>;
  getChattiness: () => Promise<Chattiness>;
  /** a waiting "talk to X" of the player started: the talk begins when the twin gets there */
  onTalk?: (twinId: string, talk: PendingTalk) => void;
  db?: DB;
  now?: () => Date;
  random?: () => number;
}

export interface NextStepLoop {
  stop(): void;
  /** One round now (also used by tests). Returns how many twins started something. */
  tick(): Promise<number>;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Start a step: an automatic act order at the place (held for the activity +
 * the walk), energy spent or restored, its story for when it is over. An invited partner who agrees
 * (and isn't too tired for something tiring) gets the matching order; a "no" is
 * remembered and the twin goes alone.
 */
export async function applyStep(db: DB, twin: Twin, step: NextStep, now: Date, random: () => number = Math.random): Promise<Twin> {
  const repo = new DrizzleTwinRepository(db);
  const memRepo = new DrizzleMemoryRepository(db);
  const relRepo = new DrizzleRelationshipRepository(db);

  let res = resolveAction({ action: step.action, target: step.partner });
  if (!res.ok) res = resolveAction({ action: placeOf(step.zone)?.mainAction ?? "sit" });
  if (!res.ok) return twin;
  // "cook": the dish rides on the action; an invited partner cooks the same dish
  const action = withDish(res.action, step.dish, random);
  const zone = step.zone;

  let partner: Twin | null = null;
  let declined: Twin | null = null;
  const all = await repo.listAll();
  if (step.partner) {
    const p = all.find((t) => t.id !== twin.id && sameName(t.name, step.partner!));
    if (p && !isOrderActive(p.order, now)) {
      const feeling = (await relRepo.get(p.id, twin.id))?.score ?? 0;
      const def = findAction(action.id);
      const tooTired = isTired(staminaOf(p, now)) && isTiring(action, zone);
      if (def && consentGiven(def, feeling) && !tooTired) partner = p;
      else declined = p;
    }
  }

  const orderWith = (withName: string | null, who: Twin, story: string): OwnerOrder => ({
    ...orderEnergy(staminaOf(who, now), action, zone),
    kind: "act",
    auto: true,
    zone,
    targetName: withName,
    label: withName ? `${action.label} with ${withName}` : action.label,
    issuedAt: now.toISOString(),
    holdUntil: new Date(now.getTime() + actHoldMs(action)).toISOString(),
    action: { ...action, targetName: withName },
    story: { text: story }
  });
  const remember = (twinId: string, content: string) =>
    memRepo.append({ id: randomUUID(), twinId, kind: "act", content, importance: 1, createdAt: now.toISOString() });

  const updated: Twin = {
    ...settled(twin, now),
    locationZone: zone,
    order: orderWith(partner?.name ?? null, twin, storyOr(
      plainStory(twin.name, zone, action.label, partner?.name),
      // the planner's plain story doesn't know the dish yet
      step.narrative === plainStory(twin.name, zone, findAction(action.id)?.label ?? "") ? "" : step.narrative,
      all.filter((t) => t.id !== twin.id).map((t) => t.name), partner?.name ?? null
    ))
  };
  await repo.save(updated);

  if (partner) {
    await repo.save({ ...settled(partner, now), locationZone: zone, order: orderWith(twin.name, partner, `${partner.name} joined ${twin.name} to ${action.label}.`) });
    await relRepo.applyDelta(twin.id, partner.id, 2);
    await relRepo.applyDelta(partner.id, twin.id, 2);
  } else if (declined) {
    await remember(twin.id, `${declined.name} said no when ${twin.name} asked them to ${action.label} together.`);
    await relRepo.applyDelta(twin.id, declined.id, -2);
  }
  return updated;
}

/**
 * Pick the step to start now from a plan, re-checked against the village as it
 * is: a full place is skipped; a tiring step while tired becomes rest and drops
 * the rest of the plan; a busy or missing partner means going alone. Nothing
 * usable → a rule-based step. Returns the step and what is left of the plan.
 */
function chooseStep(
  twin: Twin, plan: NextStep[], all: Twin[], now: Date, rels: Relationship[], random: () => number
): { step: NextStep; rest: NextStep[] } {
  const ctx = nextStepContext(twin, all, now, rels, []);
  const queue = [...plan];
  while (queue.length > 0) {
    const step = queue.shift()!;
    const place = ctx.places.find((p) => p.zone === step.zone);
    if (!place) continue; // full now: on to the next planned step
    if (isTired(ctx.stamina) && isTiring(findAction(step.action) ?? null, step.zone)) {
      return { step: restStep(twin, ctx, ctx.stamina, random), rest: [] };
    }
    let partner = step.partner;
    if (partner) {
      const p = all.find((t) => t.id !== twin.id && sameName(t.name, partner!));
      if (!p || isOrderActive(p.order, now) || place.free < 2) partner = null;
    }
    // planned in daylight, dark now: no sunbathing, the place's own activity instead
    const gone = step.action === "sunbathe" && !place.actions.some((a) => a.id === step.action);
    return { step: { ...step, partner, ...(gone ? { action: place.actions[0].id, narrative: "" } : {}) }, rest: queue };
  }
  return { step: ruleNextStep(twin, ctx, random), rest: [] };
}

/** The player's next order from the same message; one that can't be done is skipped. False when none could start. */
async function startWaitingOrder(db: DB, twin: Twin, now: Date, onTalk: NextStepLoopOptions["onTalk"]): Promise<boolean> {
  const repo = new DrizzleTwinRepository(db);
  const waiting = [...(twin.order?.next ?? [])];
  const free: Twin = { ...settled(twin, now), order: null };
  while (waiting.length > 0) {
    const done = await executeCommand(db, free, waiting.shift()!, await repo.listAll(), now);
    if (!done.changed) continue;
    const order = done.twin.order;
    await repo.save(order && waiting.length > 0 ? { ...done.twin, order: { ...order, next: waiting } } : done.twin);
    if (order?.kind === "talk_to" && done.targetTwinId) onTalk?.(twin.id, talkOf(order, done.targetTwinId));
    return true;
  }
  await repo.save(free);
  return false;
}

export function startNextStepLoop(opts: NextStepLoopOptions): NextStepLoop {
  const now = opts.now ?? (() => new Date());
  const random = opts.random ?? Math.random;
  /** when each AI planning call of the last minute happened */
  const calls: number[] = [];
  let running = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tick = async (): Promise<number> => {
    if (running || !opts.isWatched()) return 0; // paused: nobody is watching
    running = true;
    const held: string[] = [];
    try {
      const db = opts.db ?? getDb();
      const repo = new DrizzleTwinRepository(db);
      const t = now();
      let all = await repo.listAll();

      // a plan dies with an owner order, deactivation or deletion
      const living = new Set(all.map((x) => x.id));
      for (const id of queuedTwinIds()) if (!living.has(id)) clearQueuedSteps(id);
      for (const x of all) if (isOrderActive(x.order, t) && !x.order!.auto) clearQueuedSteps(x.id);

      // the player's own waiting orders come before anything a twin would pick itself
      let followed = 0;
      for (const x of all) {
        if (!x.order?.next?.length || isOrderActive(x.order, t) || isClaimed(x.id)) continue;
        if (await startWaitingOrder(db, x, t, opts.onTalk)) followed++;
      }
      if (followed > 0) {
        await opts.emitWorld();
        all = await repo.listAll();
      }

      // due = finished its activity (or never had one); longest-waiting first
      const endOf = (x: Twin) => (x.order ? Date.parse(x.order.holdUntil) : 0);
      const due = all.filter((x) => !isOrderActive(x.order, t) && !isClaimed(x.id)).sort((a, b) => endOf(a) - endOf(b));
      if (due.length === 0) return followed;

      const llm = await opts.getLlm();
      const cap = NEXT_STEP_CAP[await opts.getChattiness()] ?? NEXT_STEP_CAP.normal;
      while (calls.length > 0 && t.getTime() - calls[0] >= WINDOW_MS) calls.shift();
      let budget = Math.max(0, cap - calls.length);

      type Job = { twin: Twin; kind: "queue" | "plan" | "rule" };
      const jobs: Job[] = [];
      for (const x of due) {
        if (queuedSteps(x.id).length > 0) jobs.push({ twin: x, kind: "queue" }); // free: no AI call
        // my twin first: only the player's own twin plans with AI; the others follow the rules
        else if (!llm || !isMainTwin(x)) jobs.push({ twin: x, kind: "rule" });
        else if (budget > 0) {
          budget--;
          calls.push(t.getTime());
          jobs.push({ twin: x, kind: "plan" });
        } // else: waits for a planning slot, loitering where it is
      }
      if (jobs.length === 0) return followed;
      held.push(...jobs.map((j) => j.twin.id));
      claimTwins(held);

      const relRepo = new DrizzleRelationshipRepository(db);
      const memRepo = new DrizzleMemoryRepository(db);
      const rels = await relRepo.listAll();
      const family = await loadFamily(db, all);
      const plans = await Promise.all(
        jobs.map(async (j): Promise<NextStep[] | null> => {
          if (j.kind !== "plan" || !llm) return null;
          const facts = (await memRepo.recent(j.twin.id, 10)).filter((m) => m.kind === OWNER_FACT_KIND).map((m) => m.content);
          return planNextSteps(j.twin, nextStepContext(j.twin, all, t, rels, facts, family), llm, { random });
        })
      );

      // apply one by one on fresh state, so two twins can't take the last spot
      all = await repo.listAll();
      let started = 0;
      for (let i = 0; i < jobs.length; i++) {
        const fresh = all.find((x) => x.id === jobs[i].twin.id);
        if (!fresh) {
          clearQueuedSteps(jobs[i].twin.id);
          continue;
        }
        if (isOrderActive(fresh.order, t)) {
          // got an order meanwhile: invited along (keep the new plan for later) or the owner's (drop it)
          if (fresh.order!.auto && plans[i]) setQueuedSteps(fresh.id, plans[i]!);
          else if (!fresh.order!.auto) clearQueuedSteps(fresh.id);
          continue;
        }
        const plan = plans[i] ?? queuedSteps(fresh.id);
        const { step, rest } = chooseStep(fresh, plan, all, t, rels, random);
        setQueuedSteps(fresh.id, rest);
        await applyStep(db, fresh, step, t, random);
        started++;
        all = await repo.listAll();
      }
      if (started > 0) await opts.emitWorld();
      return followed + started;
    } catch (e) {
      console.error("next-step loop tick failed:", e);
      return 0;
    } finally {
      releaseTwins(held);
      running = false;
    }
  };

  const loop = async () => {
    if (stopped) return;
    await tick();
    if (!stopped) timer = setTimeout(() => void loop(), TICK_MS);
  };
  timer = setTimeout(() => void loop(), TICK_MS);

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
    tick
  };
}
