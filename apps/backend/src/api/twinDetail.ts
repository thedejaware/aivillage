import {
  colorForId, familyFeeling, isOrderActive, isWalking, MAX_STAMINA, labelFor, orderStatus, ZONE_DISPLAY,
  type TwinDetail
} from "@aivillage/shared";
import { energyPlanOf } from "@aivillage/shared";
import { staminaOf } from "../sim/activity.js";
import type { DB } from "../db/client.js";
import { getDb } from "../db/appDb.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { DrizzleFamilyRepository } from "../db/familyRepository.js";
import { familyRoleOf } from "@aivillage/shared";
import { popularityScores } from "../sim/popularity.js";
import { OWNER_FACT_KIND } from "../chat/twinChat.js";

/**
 * The Inspector card for any villager. Public view: the owner's private facts
 * (what they told their twin in chat) never leave the owner's own panel.
 */
export async function twinDetail(
  twinId: string,
  viewerUserId: string | null,
  dbOverride?: DB,
  now: Date = new Date()
): Promise<TwinDetail | null> {
  const db = dbOverride ?? getDb();
  const twins = await new DrizzleTwinRepository(db).listAll();
  const twin = twins.find((t) => t.id === twinId);
  if (!twin) return null;

  const relRepo = new DrizzleRelationshipRepository(db);
  const allRels = await relRepo.listAll();
  const pop = popularityScores(allRels);
  const ranked = [...twins].sort((a, b) => (pop.get(b.id) ?? 0) - (pop.get(a.id) ?? 0));
  const links = await new DrizzleFamilyRepository(db).listAll();
  const scores = new Map(allRels.filter((r) => r.fromTwinId === twin.id).map((r) => [r.toTwinId, r.score] as const));

  const relationships = twins
    .filter((t) => t.id !== twin.id)
    .map((t) => ({ id: t.id, name: t.name, score: scores.get(t.id) ?? 0, family: familyRoleOf(links, t.id, twin.id) }))
    .filter((t) => t.family || t.score !== 0)
    .sort((a, b) => b.score - a.score)
    .map(({ id, name, score, family }) => ({ id, name, label: family ? familyFeeling(score) : labelFor(score), score, ...(family ? { family } : {}) }));

  const recent = (await new DrizzleMemoryRepository(db).recent(twin.id, 12))
    .filter((m) => m.kind !== OWNER_FACT_KIND)
    .slice(0, 8)
    .map((m) => ({ id: m.id, kind: m.kind, content: m.content, createdAt: m.createdAt }));

  const order = twin.order && isOrderActive(twin.order, now) ? twin.order : null;

  return {
    id: twin.id,
    name: twin.name,
    colorHex: colorForId(twin.id),
    isNpc: twin.isNpc,
    isMine: viewerUserId !== null && twin.ownerUserId === viewerUserId,
    traits: twin.traits,
    goals: twin.goals,
    zone: twin.locationZone,
    zoneLabel: ZONE_DISPLAY[twin.locationZone] ?? twin.locationZone,
    reputation: twin.reputation,
    energy: twin.energy,
    stamina: staminaOf(twin, now),
    energyPlan: energyPlanOf(twin.stamina ?? MAX_STAMINA, twin.order, now),
    popularity: pop.get(twin.id) ?? 0,
    rank: ranked.findIndex((t) => t.id === twin.id) + 1,
    villagerCount: twins.length,
    orderStatus: order ? orderStatus(order, Boolean(order.arrivedAt)) : null,
    onTheWay: isWalking(order, now),
    relationships,
    recent
  };
}
