import { and, eq } from "drizzle-orm";
import { isFamilyRole, type FamilyLink, type Twin } from "@aivillage/shared";
import type { DB } from "./client.js";
import { familyLinks } from "./schema.js";
import { familyOf, type Family } from "../agent/family.js";

/** One row per pair, whoever it was set from: the smaller id is always A. */
const ordered = (l: FamilyLink): FamilyLink => (l.aId < l.bId ? l : { aId: l.bId, bId: l.aId, aRole: l.bRole, bRole: l.aRole });

export class DrizzleFamilyRepository {
  constructor(private readonly db: DB) {}

  async listAll(): Promise<FamilyLink[]> {
    const rows = await this.db.select().from(familyLinks);
    return rows.flatMap((r) => (isFamilyRole(r.aRole) && isFamilyRole(r.bRole) ? [{ aId: r.aId, bId: r.bId, aRole: r.aRole, bRole: r.bRole }] : []));
  }

  async save(link: FamilyLink): Promise<void> {
    const row = ordered(link);
    await this.db.insert(familyLinks).values(row)
      .onConflictDoUpdate({ target: [familyLinks.aId, familyLinks.bId], set: { aRole: row.aRole, bRole: row.bRole } });
  }

  async remove(one: string, other: string): Promise<void> {
    const [a, b] = one < other ? [one, other] : [other, one];
    await this.db.delete(familyLinks).where(and(eq(familyLinks.aId, a), eq(familyLinks.bId, b)));
  }
}

/** The family links between these twins, for the AI. */
export const loadFamily = async (db: DB, twins: Pick<Twin, "id" | "name">[]): Promise<Family> =>
  familyOf(await new DrizzleFamilyRepository(db).listAll(), twins);
