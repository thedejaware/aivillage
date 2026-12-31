import { and, eq, sql } from "drizzle-orm";
import { isOrderActive, type OwnerOrder } from "@aivillage/shared";
import type { DB } from "./client.js";
import { memories, twins } from "./schema.js";
import { endingOf, storyWithout, toldStory } from "../sim/story.js";

/**
 * A twin's order made way for `next` (null = none): tell the story of the old
 * one as it really ended, and correct the one its partner still carries.
 */
export async function tellEndedStory(
  db: DB, who: { id: string; name: string }, old: OwnerOrder | null, next: OwnerOrder | null, now: Date
): Promise<void> {
  if (!old?.story || old.issuedAt === next?.issuedAt) return;
  const at = next ? new Date(next.issuedAt) : now;
  const ending = endingOf(old, at);
  const content = toldStory(who.name, old, ending);
  if (content) {
    const createdAt = new Date(Math.min(at.getTime(), Date.parse(old.holdUntil)));
    const both = old.story.also && ending === "done" ? [who.id, old.story.also] : [who.id];
    await db.insert(memories).values(both.map((twinId) => ({ twinId, kind: "act", content, importance: 1, createdAt })));
  }
  if (ending === "done" || !old.targetName) return;
  const [partner] = await db.select().from(twins).where(and(eq(twins.name, old.targetName), eq(twins.active, true))).limit(1);
  const theirs = partner?.ownerOrder;
  if (!theirs?.story || theirs.targetName !== who.name || theirs.zone !== old.zone || !isOrderActive(theirs, at)) return;
  const text = storyWithout(partner.name, theirs, who.name, ending);
  await db.update(twins)
    .set({ ownerOrder: sql`jsonb_set(${twins.ownerOrder}, '{story,text}', to_jsonb(${text}::text))` })
    .where(eq(twins.id, partner.id));
}
