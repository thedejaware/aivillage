import { randomUUID } from "node:crypto";
import { placeOf } from "@aivillage/shared";
import type { Twin, TwinCommand, OwnerOrder, PerformedAction } from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { applyCommand } from "./commands.js";
import { orderEnergy, settled, staminaOf } from "../sim/activity.js";
import { clearQueuedSteps } from "../sim/stepQueue.js";

export interface ExecutedCommand {
  /** the twin with its new order (the caller saves it) */
  twin: Twin;
  changed: boolean;
  /** the villager it goes to, or takes along */
  targetTwinId: string | null;
  refusal?: string;
  /** what the twin must say no matter what the model said */
  reply?: string;
}

/** Do what the player ordered: the order itself, its memory, and what it means for a partner. */
export async function executeCommand(db: DB, twin: Twin, command: TwinCommand, all: Twin[], now: Date): Promise<ExecutedCommand> {
  const twinRepo = new DrizzleTwinRepository(db);
  const memRepo = new DrizzleMemoryRepository(db);
  const relRepo = new DrizzleRelationshipRepository(db);
  // touch needs consent: how does each villager feel about this twin?
  const feelingTowardMe = new Map((await relRepo.listAll()).filter((r) => r.toTwinId === twin.id).map((r) => [r.fromTwinId, r.score]));
  const applied = applyCommand(twin, command, all, now, (id) => feelingTowardMe.get(id) ?? 0);
  let reply = applied.reply;
  if (!applied.changed) return { twin, changed: false, targetTwinId: null, refusal: applied.refusal, reply };

  clearQueuedSteps(twin.id); // the owner's word replaces the twin's own plan
  const order = applied.twin.order;
  if (order) {
    await memRepo.append({
      id: randomUUID(), twinId: twin.id, kind: "order",
      content: `${twin.name}: ${order.label.toLowerCase()}.`,
      importance: 1, createdAt: now.toISOString()
    });
  }
  if (order?.kind === "act" && order.action && applied.target) {
    if (placeOf(order.action.place)) await bringAlong(applied.twin, applied.target, order, twinRepo, relRepo, memRepo, now);
    else await recordSocialAction(twin, applied.target, order.action, relRepo, memRepo, now);
  }
  if (order?.action && applied.declinedBy) {
    const no = applied.declinedBy;
    reply = `${no.name} doesn't want to come — I'll ${order.action.label} on my own.`;
    await relRepo.applyDelta(twin.id, no.id, -2);
    const line = `${no.name} said no when ${twin.name} asked them to ${order.action.label} together.`;
    for (const twinId of [twin.id, no.id]) {
      await memRepo.append({ id: randomUUID(), twinId, kind: "act", content: line, importance: 1, createdAt: now.toISOString() });
    }
  }
  return { twin: applied.twin, changed: true, targetTwinId: applied.target?.id ?? null, refusal: applied.refusal, reply };
}

/** Touch changes feelings: an accepted hug brings two twins closer, a refusal stings. Both remember it. */
async function recordSocialAction(
  actor: Twin,
  target: Twin,
  action: PerformedAction,
  relRepo: DrizzleRelationshipRepository,
  memRepo: DrizzleMemoryRepository,
  at: Date
): Promise<void> {
  const line = action.refused
    ? `${actor.name} tried to ${action.label} ${target.name}, but ${target.name} said no.`
    : `${actor.name} and ${target.name} shared a ${action.label}.`;
  if (action.refused) {
    await relRepo.applyDelta(actor.id, target.id, -3);
  } else {
    await relRepo.applyDelta(actor.id, target.id, 3);
    await relRepo.applyDelta(target.id, actor.id, 4);
  }
  for (const twinId of [actor.id, target.id]) {
    await memRepo.append({ id: randomUUID(), twinId, kind: "act", content: line, importance: 2, createdAt: at.toISOString() });
  }
}

/** "Take Sena to the cinema" / "cook pasta with Sena": the partner agreed and comes along — same activity (same dish), same place. */
async function bringAlong(
  actor: Twin,
  partner: Twin,
  order: OwnerOrder,
  twinRepo: DrizzleTwinRepository,
  relRepo: DrizzleRelationshipRepository,
  memRepo: DrizzleMemoryRepository,
  at: Date
): Promise<void> {
  const action = order.action!;
  clearQueuedSteps(partner.id);
  await twinRepo.save({
    ...settled(partner, at),
    locationZone: order.zone,
    order: {
      ...order, auto: true, targetName: actor.name,
      ...orderEnergy(staminaOf(partner, at), action, order.zone),
      label: `${action.label} with ${actor.name}`,
      action: { ...action, targetName: actor.name, refused: false }
    }
  });
  await relRepo.applyDelta(actor.id, partner.id, 2);
  await relRepo.applyDelta(partner.id, actor.id, 2);
  const line = `${actor.name} and ${partner.name} went to ${action.label} together.`;
  for (const twinId of [actor.id, partner.id]) {
    await memRepo.append({ id: randomUUID(), twinId, kind: "act", content: line, importance: 2, createdAt: at.toISOString() });
  }
}
