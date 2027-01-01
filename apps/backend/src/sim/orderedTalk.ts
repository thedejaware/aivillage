import { randomUUID } from "node:crypto";
import { captionMs, toWorldState, DEFAULT_ZONES, type LlmClient, type OwnerOrder, type Twin, type WorldState } from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { getDb } from "../db/appDb.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleStructureRepository } from "../db/structureRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { DrizzleConversationRepository, twinRefs } from "../db/conversationRepository.js";
import { converse } from "./conversation.js";
import { orderOver } from "./activity.js";
import { placeOptions } from "../agent/nextStepPlanner.js";
import { claimTwins, releaseTwins } from "./twinLocks.js";
import { loadFamily } from "../db/familyRepository.js";
import { leaveTogether, type AgreedPlan, type LeaveDeps } from "./together.js";

/**
 * The walk over to a talk is over (at `until`). With `issuedAt` only that very
 * order: one the player gave meanwhile stays.
 */
export async function endTalkOrder(db: DB, twinId: string, now: Date, opts: { issuedAt?: string; until?: Date } = {}): Promise<void> {
  const repo = new DrizzleTwinRepository(db);
  const t = await repo.getById(twinId);
  if (t?.order?.kind !== "talk_to" || (opts.issuedAt && t.order.issuedAt !== opts.issuedAt)) return;
  await repo.save(orderOver(t, now, opts.until));
}

export interface ArrivedTalk {
  /** one frame per spoken line */
  frames: WorldState[];
  /** what both agreed to go and do together, once the lines have been read */
  agreed: AgreedPlan | null;
}

/** The places with room for both twins of a talk. */
export const placesForBoth = (all: Twin[], a: Twin, b: Twin, now: Date) =>
  placeOptions(all.filter((t) => t.id !== a.id && t.id !== b.id), "", now).filter((p) => p.free >= 2);

/**
 * The owner said "talk to Ravi": once the twin has walked over, they really
 * talk. One frame per spoken line, so the caption bar plays the whole exchange.
 * Feelings shift and both twins remember it. Never throws — a failed brain
 * just means no conversation.
 */
export async function talkOnArrival(actorId: string, targetId: string, llm: LlmClient, dbOverride?: DB): Promise<ArrivedTalk> {
  const db = dbOverride ?? getDb();
  const twinRepo = new DrizzleTwinRepository(db);
  const relRepo = new DrizzleRelationshipRepository(db);
  const memRepo = new DrizzleMemoryRepository(db);

  const readAt = new Date();
  const all = await twinRepo.listAll();
  const actor = all.find((t) => t.id === actorId);
  const target = all.find((t) => t.id === targetId);
  if (!actor || !target) return { frames: [], agreed: null };

  const issuedAt = actor.order?.issuedAt;
  // they stand together where the target is
  const zone = target.locationZone;
  let convo;
  try {
    convo = await converse(
      {
        a: actor,
        b: target,
        scoreAtoB: (await relRepo.get(actor.id, target.id))?.score ?? 0,
        scoreBtoA: (await relRepo.get(target.id, actor.id))?.score ?? 0,
        zone,
        places: placesForBoth(all, actor, target, readAt),
        family: await loadFamily(db, all),
        now: readAt,
        // "tell Ravi dinner is ready": the message is the point of the visit
        message: actor.order?.kind === "talk_to" ? actor.order.message ?? null : null
      },
      llm
    );
  } catch (e) {
    console.error("ordered conversation failed:", e);
    await endTalkOrder(db, actor.id, new Date(), { issuedAt });
    return { frames: [], agreed: null };
  }

  await relRepo.applyDelta(actor.id, target.id, convo.deltaAtoB);
  await relRepo.applyDelta(target.id, actor.id, convo.deltaBtoA);
  // they stand together until the last line has been read
  const readMs = convo.lines.reduce((sum, l) => sum + captionMs(l.text), 0);
  const readyAt = Date.now() + readMs;
  await endTalkOrder(db, actor.id, new Date(), { issuedAt, until: new Date(readyAt) });
  const answer = [...convo.lines].reverse().find((l) => l.speaker === target.name);
  const told = convo.summary ??
    `${actor.name} went to talk to ${target.name}: "${convo.lines[0].text}"${answer ? ` ${target.name}: "${answer.text}"` : ""}`;
  const summary = convo.summary ? told : convo.moment ?? told;
  for (const twinId of [actor.id, target.id]) {
    await memRepo.append({
      id: randomUUID(), twinId, kind: "chat", content: summary,
      importance: convo.moment ? 2 : 1, createdAt: new Date().toISOString()
    });
  }

  // Keep the whole talk for the Talks tab; a failed save never stops the talk.
  try {
    await new DrizzleConversationRepository(db).add({
      // a talk it started by itself is not "your order"
      zone, kind: actor.order?.auto ? "chat" : "talk", twins: twinRefs([actor, target]),
      lines: convo.lines, moment: convo.moment ?? null
    });
  } catch (e) {
    console.error("saving the conversation failed:", e);
  }

  const spot = DEFAULT_ZONES.find((z) => z.name === zone) ?? DEFAULT_ZONES[0];
  const positionsByTwinId = {
    [actor.id]: { col: spot.col - 0.8, row: spot.row + 0.3 },
    [target.id]: { col: spot.col + 0.6, row: spot.row - 0.3 }
  };
  const structures = await new DrizzleStructureRepository(db).listAll();
  const idByName = new Map([[actor.name, actor.id], [target.name, target.id]]);

  const frames = convo.lines.map((line) =>
    toWorldState({
      zones: DEFAULT_ZONES,
      twins: all,
      structures,
      positionsByTwinId,
      saysByTwinId: { [idByName.get(line.speaker)!]: `"${line.text}"` },
      now: readAt
    })
  );
  return { frames, agreed: convo.plan ? { twinIds: [actor.id, target.id], plan: convo.plan, talkIssuedAt: issuedAt, startedAt: readAt.getTime(), readyAt } : null };
}

/**
 * A plain talk from the first line to the end: the lines go out, the walk over is
 * done once they are read, and twins that agreed to do something go together.
 */
export async function runPlainTalk(
  actorId: string, targetId: string, deps: LeaveDeps & { llm: LlmClient; emitFrames: (frames: WorldState[]) => void }
): Promise<void> {
  claimTwins([actorId, targetId]); // the loops leave both alone while the AI writes
  let talk: ArrivedTalk;
  try {
    talk = await talkOnArrival(actorId, targetId, deps.llm, deps.db);
    if (talk.frames.length > 0) deps.emitFrames(talk.frames);
    if (talk.agreed) {
      if (!(await leaveTogether(talk.agreed, deps))) await deps.emitWorld();
      return;
    }
  } finally {
    releaseTwins([actorId, targetId]);
  }
  // the order ends with the last line: show it then
  const until = (await new DrizzleTwinRepository(deps.db).getById(actorId))?.order?.holdUntil ?? "";
  const left = Date.parse(until) - Date.now();
  if (talk.frames.length > 0 && left > 0) setTimeout(() => void deps.emitWorld().catch(() => {}), left + 100);
  else await deps.emitWorld();
}

/** A talk waiting for its twin to arrive: a plain talk or a persuasion. */
export interface PendingTalk {
  targetId: string;
  kind: "talk" | "persuade";
  /** persuade: what to convince the target of (null = the twin picks something itself) */
  goal?: string | null;
  /** persuade: others in it (an invitation group); they follow the outcome */
  groupIds?: string[];
  /** persuade: what led to it ("Sena and Ravi invited you to the cinema") */
  context?: string | null;
  /** persuade: the target is the player's twin and the player answers with the card */
  ownerDecides?: boolean;
}

/** The talk a talk_to order leads to. */
export const talkOf = (order: OwnerOrder, targetId: string): PendingTalk =>
  order.goal ? { targetId, kind: "persuade", goal: order.goal } : { targetId, kind: "talk" };

/**
 * A talk waits for the twin to actually arrive: a client reports arrival; a
 * fallback timer covers the case where no client is watching.
 */
export class TalkScheduler {
  private readonly pending = new Map<string, { talk: PendingTalk; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private readonly run: (actorId: string, talk: PendingTalk) => void,
    private readonly fallbackMs = 20_000
  ) {}

  schedule(actorId: string, talk: PendingTalk): void {
    this.cancel(actorId);
    const timer = setTimeout(() => this.fire(actorId), this.fallbackMs);
    this.pending.set(actorId, { talk, timer });
  }

  /** The twin reached its target. Returns false when no talk was waiting. */
  arrived(actorId: string): boolean {
    return this.fire(actorId);
  }

  cancel(actorId: string): void {
    const p = this.pending.get(actorId);
    if (p) clearTimeout(p.timer);
    this.pending.delete(actorId);
  }

  cancelAll(): void {
    for (const id of [...this.pending.keys()]) this.cancel(id);
  }

  private fire(actorId: string): boolean {
    const p = this.pending.get(actorId);
    if (!p) return false;
    this.cancel(actorId);
    this.run(actorId, p.talk);
    return true;
  }
}
