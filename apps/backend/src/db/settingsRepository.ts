import { and, eq, lt } from "drizzle-orm";
import type { Chattiness, VillageSettings } from "@aivillage/shared";
import type { DB } from "./client.js";
import { villageSettings } from "./schema.js";

const ROW_ID = "local";
const CHATTINESS: Chattiness[] = ["calm", "normal", "busy"];
/** Settings saved after "calm by default" carry this. */
const PACE_VERSION = 1;

/** The village's AI choice + chattiness (single row). */
export class DrizzleSettingsRepository {
  constructor(private readonly db: DB) {}

  async get(): Promise<VillageSettings | null> {
    const r = (await this.db.select().from(villageSettings).where(eq(villageSettings.id, ROW_ID)).limit(1))[0];
    if (!r) return null;
    return {
      provider: r.provider,
      model: r.model,
      apiKey: r.apiKey,
      baseUrl: r.baseUrl,
      chattiness: CHATTINESS.includes(r.chattiness as Chattiness) ? (r.chattiness as Chattiness) : "calm"
    };
  }

  async save(s: VillageSettings): Promise<void> {
    // any choice saved from now on is the player's own: never switched again
    const row = { id: ROW_ID, ...s, paceVersion: PACE_VERSION, updatedAt: new Date() };
    await this.db.insert(villageSettings).values(row).onConflictDoUpdate({ target: villageSettings.id, set: row });
  }

  /**
   * "My twin first": a village set up before calm became the default is
   * switched to calm, once. Returns true when it switched.
   */
  async ensureCalmOnce(): Promise<boolean> {
    const done = await this.db
      .update(villageSettings)
      .set({ chattiness: "calm", paceVersion: PACE_VERSION })
      .where(and(eq(villageSettings.id, ROW_ID), lt(villageSettings.paceVersion, PACE_VERSION)))
      .returning({ id: villageSettings.id });
    return done.length > 0;
  }
}

/** Show a key without revealing it: "••••1234". */
export function maskKey(key: string | null): string | null {
  if (!key) return null;
  return key.length > 8 ? `••••${key.slice(-4)}` : "••••";
}
