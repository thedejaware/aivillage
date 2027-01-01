import { sql } from "drizzle-orm";
import type { DB } from "./client.js";

/**
 * Tables added after the first release (family links, the village clock). The
 * server makes them at start when they are missing, so an existing village needs
 * no manual step. Only adds; same names as schema.ts, so db:push finds nothing to do.
 */
export async function ensureTables(db: DB): Promise<void> {
  await db.execute(sql`set client_min_messages to warning`);
  await db.execute(sql`
    create table if not exists "family_links" (
      "a_id" uuid not null,
      "b_id" uuid not null,
      "a_role" text not null,
      "b_role" text not null,
      constraint "family_links_a_id_b_id_pk" primary key ("a_id", "b_id"),
      constraint "family_links_a_id_twins_id_fk" foreign key ("a_id") references "twins" ("id") on delete cascade,
      constraint "family_links_b_id_twins_id_fk" foreign key ("b_id") references "twins" ("id") on delete cascade
    )`);
  await db.execute(sql`
    create table if not exists "village_clock" (
      "id" text primary key not null,
      "speed" double precision not null,
      "real_at" double precision not null,
      "village_at" double precision not null
    )`);
}
