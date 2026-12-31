import {
  TIRED_BELOW, isMainTwin, isOrderActive,
  type LlmClient, type MainMomentKind, type MomentKind, type OwnerOrder, type Twin
} from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { canJoinMoment, isBusyNow, settled, staminaOf } from "./activity.js";
import { isClaimed } from "./twinLocks.js";
import { clearQueuedSteps } from "./stepQueue.js";
import type { PendingTalk, TalkScheduler } from "./orderedTalk.js";

/**
 * "My twin first" moments: every 2–5 minutes (at calm) something happens among
 * the other twins, and the player's own twin starts something by itself. A talk
 * or a persuasion starts with a walk: the twin goes over, and the talk runs
 * once it is there (TalkScheduler).
 */

/** A twin sent to talk is held for the walk + the talk (a persuasion lasts at most 3 min). */
export const MOMENT_TALK_HOLD_MS = 240_000;
/** Of the "invitation" moments, this share is a card; the rest someone comes to convince my twin. */
const CARD_SHARE = 2 / 3;

export interface MomentDeps {
  db: DB;
  llm: LlmClient;
  now: () => Date;
  random: () => number;
  talks: TalkScheduler;
  /** the invitation card box (wired in the server) */
  invitations: { canOpen(): boolean; mainInvitable(main: Twin): boolean; showing(): boolean; start(): Promise<boolean> };
  /** is this twin in a live persuasion right now? */
  inTalk: (twinId: string) => boolean;
  /** one drama beat for these twins (runDay), optionally nudged toward a big move */
  runBeat: (twinIds: string[], nudgeBigMove: boolean) => Promise<void>;
}

const pick = <T>(xs: T[], random: () => number): T => xs[Math.min(xs.length - 1, Math.floor(random() * xs.length))];

/** Halfway through a meal: a started meal always finishes. */
const isCooking = (t: Twin, now: Date): boolean => isOrderActive(t.order, now) && t.order!.action?.id === "cook";

/** Someone a talk can come to: not held by a loop, not following the player's order, not asleep or swimming. */
function canBeTalkedTo(t: Twin, now: Date, inTalk: (id: string) => boolean): boolean {
  if (isClaimed(t.id) || inTalk(t.id) || isBusyNow(t, now)) return false;
  return !(isOrderActive(t.order, now) && !t.order!.auto);
}

/** The player's twin can start (or be pulled into) something on its own. */
function mainIsFree(t: Twin, now: Date, inTalk: (id: string) => boolean): boolean {
  return canBeTalkedTo(t, now, inTalk) && !isCooking(t, now);
}

/** Send `actor` walking to `target`; the talk (or persuasion) starts on arrival. */
export async function sendToTalk(db: DB, actor: Twin, target: Twin, talk: PendingTalk, talks: TalkScheduler, now: Date): Promise<void> {
  const order: OwnerOrder = {
    kind: "talk_to",
    auto: true,
    zone: target.locationZone,
    targetName: target.name,
    label: `Going to talk to ${target.name}`,
    issuedAt: now.toISOString(),
    holdUntil: new Date(now.getTime() + MOMENT_TALK_HOLD_MS).toISOString()
  };
  clearQueuedSteps(actor.id); // a new plan is written after the talk
  await new DrizzleTwinRepository(db).save({ ...settled(actor, now), locationZone: target.locationZone, order });
  talks.schedule(actor.id, talk);
}

/** The walk over to a talk is off (the talk can't happen): the twin is free again. Other orders stay. */
export async function endWalk(db: DB, twinId: string, now: Date): Promise<void> {
  const repo = new DrizzleTwinRepository(db);
  const t = (await repo.listAll()).find((x) => x.id === twinId);
  if (t?.order?.kind === "talk_to" && t.order.auto) await repo.save({ ...settled(t, now), order: null });
}

/** A moment among the other twins. Returns what happened, or null when nobody was free. */
export async function runOthersMoment(kind: MomentKind, d: MomentDeps): Promise<MomentKind | null> {
  const now = d.now();
  const all = await new DrizzleTwinRepository(d.db).listAll();
  const main = all.find(isMainTwin) ?? null;
  const actors = all.filter((t) => canJoinMoment(t, now) && !d.inTalk(t.id) && !isCooking(t, now));

  if (kind === "bigmove") {
    if (actors.length === 0) return null;
    await d.runBeat([pick(actors, d.random).id], true);
    return "bigmove";
  }

  if (kind === "invitation") {
    if (main && d.invitations.canOpen() && d.invitations.mainInvitable(main)) {
      if (d.random() < CARD_SHARE) {
        if (await d.invitations.start()) return "invitation";
      } else if (actors.length > 0) {
        // someone comes to talk my twin into something; I answer with the card
        const actor = pick(actors, d.random);
        await sendToTalk(d.db, actor, main, { targetId: main.id, kind: "persuade", goal: null, ownerDecides: true }, d.talks, now);
        return "invitation";
      }
    }
    kind = "conversation"; // no card now: an ordinary talk instead
  }

  if (actors.length === 0) return null;
  const actor = pick(actors, d.random);
  const targets = all.filter((t) => t.id !== actor.id && !isMainTwin(t) && canBeTalkedTo(t, now, d.inTalk));
  if (targets.length === 0) return null;
  const target = pick(targets, d.random);
  const talk: PendingTalk = kind === "persuasion" ? { targetId: target.id, kind: "persuade", goal: null } : { targetId: target.id, kind: "talk" };
  await sendToTalk(d.db, actor, target, talk, d.talks, now);
  return kind;
}

/** Something the player's own twin starts by itself. Returns what happened, or null when it isn't free. */
export async function runMainMoment(kind: MainMomentKind, d: MomentDeps): Promise<MainMomentKind | null> {
  const now = d.now();
  const all = await new DrizzleTwinRepository(d.db).listAll();
  const main = all.find(isMainTwin);
  // a card is waiting for the player's answer: the twin doesn't run off meanwhile
  if (!main || !mainIsFree(main, now, d.inTalk) || d.invitations.showing()) return null;

  if (kind === "beat") {
    await d.runBeat([main.id], false);
    return "beat";
  }
  if (kind === "persuade" && staminaOf(main, now) < TIRED_BELOW) return null;

  const others = all.filter((t) => t.id !== main.id && canBeTalkedTo(t, now, d.inTalk));
  if (others.length === 0) return null;
  // it goes to people it likes: one of its three favourites
  const feelings = new Map((await new DrizzleRelationshipRepository(d.db).listFrom(main.id)).map((r) => [r.toTwinId, r.score]));
  const ranked = [...others].sort((a, b) => (feelings.get(b.id) ?? 0) - (feelings.get(a.id) ?? 0));
  const target = pick(ranked.slice(0, 3), d.random);
  const talk: PendingTalk = kind === "persuade" ? { targetId: target.id, kind: "persuade", goal: null } : { targetId: target.id, kind: "talk" };
  await sendToTalk(d.db, main, target, talk, d.talks, now);
  return kind;
}
