import { and, eq, sql } from "drizzle-orm";
import { isOrderActive, isSpeed, repace, withSpeed, type Speed, type VillageClock } from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { twins, villageClock } from "../db/schema.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { currentClock, setClock } from "../sim/villageTime.js";
import { VillageError } from "./village.js";

const ROW_ID = "local";

/** The clock as it was when the server stopped. */
export async function loadClock(db: DB): Promise<void> {
  const r = (await db.select().from(villageClock).where(eq(villageClock.id, ROW_ID)).limit(1))[0];
  if (r && isSpeed(r.speed)) setClock({ speed: r.speed, realAt: r.realAt, villageAt: r.villageAt });
}

/**
 * The village lives faster (or normally again): the clock, and everything the
 * twins are doing now. New orders follow when they are saved (twinRepository).
 */
export async function setVillageSpeed(db: DB, speed: Speed, now: Date): Promise<VillageClock> {
  if (!isSpeed(speed)) throw new VillageError("invalid", "the village can't run at that speed");
  const clock = withSpeed(currentClock(), speed, now.getTime());
  const row = { id: ROW_ID, ...clock };
  await db.insert(villageClock).values(row).onConflictDoUpdate({ target: villageClock.id, set: row });
  setClock(clock);
  for (const t of await new DrizzleTwinRepository(db).listAll()) {
    if (!t.order || !isOrderActive(t.order, now)) continue;
    const order = repace(t.order, speed, now.getTime());
    // only this very order: one that came meanwhile is already made for the new speed
    if (order !== t.order) await db.update(twins).set({ ownerOrder: order }).where(and(eq(twins.id, t.id), sql`${twins.ownerOrder}->>'issuedAt' = ${order.issuedAt}`));
  }
  return clock;
}
