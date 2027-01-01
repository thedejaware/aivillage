import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { MAX_TWINS, DEFAULT_APPEARANCE, LAYOUT_VERSION } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import {
  ensureLocalOwner, villageInfo, createTwin, updateTwin, deactivateTwin, activateTwin, deleteTwin, deleteAllTwins, VillageError
} from "../../src/village/village.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleConversationRepository, twinRefs } from "../../src/db/conversationRepository.js";
import { DrizzleSettingsRepository } from "../../src/db/settingsRepository.js";
import { queuedTwinIds, setQueuedSteps } from "../../src/sim/stepQueue.js";

let tdb: TestDb;
beforeEach(async () => { tdb = await startTestDb(); });
afterEach(async () => { await tdb.stop(); });

// @ts-expect-error drizzle exposes the raw client
const sql = () => tdb.db.session.client as { unsafe: (q: string) => Promise<Record<string, unknown>[]> };
const look = { ...DEFAULT_APPEARANCE, hair: "afro" };

describe("local owner", () => {
  it("is created once and reused", async () => {
    const a = await ensureLocalOwner(tdb.db);
    const b = await ensureLocalOwner(tdb.db);
    expect(a).toBe(b);
    expect((await sql().unsafe("select count(*)::int as n from users"))[0].n).toBe(1);
  });
});

describe("createTwin", () => {
  it("the first main twin becomes the active main", async () => {
    const t = await createTwin(tdb.db, { name: "  Mehmet Akin ", appearance: look, role: "main", personality: "curious", goal: "make friends" });
    expect(t).toMatchObject({ name: "Mehmet Akin", role: "main", active: true, appearance: look, traits: ["curious"], goals: ["make friends"] });
    const info = await villageInfo(tdb.db);
    expect(info.mainTwinId).toBe(t.id);
    expect(t.ownerUserId).toBe(info.ownerId);
  });
  it("a second main twin is created deactivated (only one main is active)", async () => {
    const first = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    const second = await createTwin(tdb.db, { name: "Memo 2", appearance: look, role: "main" });
    expect(second.active).toBe(false);
    expect((await villageInfo(tdb.db)).mainTwinId).toBe(first.id);
  });
  it("villagers belong to nobody and live in the village", async () => {
    const v = await createTwin(tdb.db, { name: "Mom", appearance: look, role: "villager" });
    expect(v).toMatchObject({ role: "villager", active: true, ownerUserId: null, isNpc: true });
  });
  it("needs a name", async () => {
    await expect(createTwin(tdb.db, { name: "   ", appearance: look, role: "villager" })).rejects.toBeInstanceOf(VillageError);
  });
  it(`stops at ${MAX_TWINS} twins living in the village`, async () => {
    for (let i = 0; i < MAX_TWINS; i++) await createTwin(tdb.db, { name: `V${i}`, appearance: look, role: "villager" });
    await expect(createTwin(tdb.db, { name: "One too many", appearance: look, role: "villager" })).rejects.toMatchObject({ code: "limit" });
  });
  it("cleans unknown appearance values", async () => {
    const t = await createTwin(tdb.db, { name: "X", appearance: { hair: "dragon-scales" } as never, role: "villager" });
    expect(t.appearance!.hair).toBe(DEFAULT_APPEARANCE.hair);
  });
});

describe("updateTwin", () => {
  it("changes name, look, traits and goals", async () => {
    const t = await createTwin(tdb.db, { name: "Mom", appearance: look, role: "villager" });
    const u = await updateTwin(tdb.db, t.id, { name: "Mum", appearance: { ...look, outfit: "suit" }, traits: ["warm"], goals: ["cook"] });
    expect(u).toMatchObject({ name: "Mum", traits: ["warm"], goals: ["cook"] });
    expect(u.appearance!.outfit).toBe("suit");
  });
});

describe("deactivate / activate", () => {
  it("deactivating hides the twin but keeps its data", async () => {
    const t = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    await sql().unsafe(`insert into memories (twin_id, kind, content) values ('${t.id}', 'chat', 'hello')`);
    await deactivateTwin(tdb.db, t.id);
    const repo = new DrizzleTwinRepository(tdb.db);
    expect((await repo.listAll()).length).toBe(0);
    expect((await repo.getById(t.id))!.active).toBe(false);
    expect((await sql().unsafe("select count(*)::int as n from memories"))[0].n).toBe(1);
    expect((await villageInfo(tdb.db)).mainTwinId).toBeNull();
  });
  it("activating a main twin swaps out the current main", async () => {
    const a = await createTwin(tdb.db, { name: "A", appearance: look, role: "main" });
    const b = await createTwin(tdb.db, { name: "B", appearance: look, role: "main" });
    await activateTwin(tdb.db, b.id);
    const repo = new DrizzleTwinRepository(tdb.db);
    expect((await repo.getById(a.id))!.active).toBe(false);
    expect((await villageInfo(tdb.db)).mainTwinId).toBe(b.id);
  });
  it("cannot bring a villager back into a full village", async () => {
    const gone = await createTwin(tdb.db, { name: "Gone", appearance: look, role: "villager" });
    await deactivateTwin(tdb.db, gone.id);
    for (let i = 0; i < MAX_TWINS; i++) await createTwin(tdb.db, { name: `V${i}`, appearance: look, role: "villager" });
    await expect(activateTwin(tdb.db, gone.id)).rejects.toMatchObject({ code: "limit" });
  });
});

describe("deleteTwin", () => {
  it("removes the twin and everything about it", async () => {
    const me = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    const mom = await createTwin(tdb.db, { name: "Mom", appearance: look, role: "villager" });
    const owner = (await villageInfo(tdb.db)).ownerId;
    await sql().unsafe(`
      insert into memories (twin_id, kind, content) values ('${mom.id}', 'chat', 'x'), ('${me.id}', 'chat', 'y');
      insert into relationships (from_twin_id, to_twin_id, score) values ('${mom.id}', '${me.id}', 10), ('${me.id}', '${mom.id}', 20);
      insert into chat_messages (twin_id, role, content) values ('${mom.id}', 'owner', 'hi');
      insert into approvals (user_id, twin_id, kind, payload) values ('${owner}', '${mom.id}', 'social_move', '{}');
    `);
    await deleteTwin(tdb.db, mom.id);
    expect(await new DrizzleTwinRepository(tdb.db).getById(mom.id)).toBeNull();
    for (const table of ["memories", "chat_messages", "approvals"]) {
      expect((await sql().unsafe(`select count(*)::int as n from ${table} where twin_id = '${mom.id}'`))[0].n, table).toBe(0);
    }
    expect((await sql().unsafe(`select count(*)::int as n from relationships`))[0].n).toBe(0);
    expect((await sql().unsafe(`select count(*)::int as n from memories`))[0].n).toBe(1); // Memo's own memory stays
  });
  it("unknown twin → not_found", async () => {
    await expect(deleteTwin(tdb.db, "00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("savePoses", () => {
  it("stores each twin's exact spot and venue", async () => {
    const { savePoses } = await import("../../src/village/village.js");
    const t = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    await savePoses(tdb.db, [{ id: t.id, x: -3.2, z: 1.4, yaw: 1.1, zone: "maker_space" }, { id: "00000000-0000-0000-0000-000000000000", x: 0, z: 0, yaw: 0, zone: "plaza" }]);
    const saved = await new DrizzleTwinRepository(tdb.db).getById(t.id);
    expect(saved!.pose).toEqual({ x: -3.2, z: 1.4, yaw: 1.1, zone: "maker_space", layout: LAYOUT_VERSION });
    expect(saved!.locationZone).toBe("maker_space");
  });

  it("an unknown zone keeps the twin's venue; stamina survives a pose save", async () => {
    const { savePoses } = await import("../../src/village/village.js");
    const t = await createTwin(tdb.db, { name: "Odd", appearance: look, role: "villager", zone: "gym" });
    await savePoses(tdb.db, [{ id: t.id, x: 1, z: 2, yaw: 0, zone: "old_moon_base" }]);
    const saved = await new DrizzleTwinRepository(tdb.db).getById(t.id);
    expect(saved!.locationZone).toBe("gym");
    // only the pose is touched: stamina written meanwhile survives
    const repo = new DrizzleTwinRepository(tdb.db);
    await repo.save({ ...saved!, stamina: 42 });
    await savePoses(tdb.db, [{ id: t.id, x: 1, z: 2, yaw: 0, zone: "pool" }]);
    expect((await repo.getById(t.id))!).toMatchObject({ stamina: 42, locationZone: "pool" });
  });
});

describe("savePoses while a twin is on its way", () => {
  it("passing another place never replaces the destination", async () => {
    const { savePoses } = await import("../../src/village/village.js");
    const t = await createTwin(tdb.db, { name: "Walker", appearance: look, role: "villager", zone: "garden" });
    const repo = new DrizzleTwinRepository(tdb.db);
    const order = { kind: "go" as const, zone: "garden", targetName: null, label: "Heading to THE GARDEN",
      issuedAt: new Date().toISOString(), holdUntil: new Date(Date.now() + 60_000).toISOString() };
    await repo.save({ ...(await repo.getById(t.id))!, order });
    await savePoses(tdb.db, [{ id: t.id, x: 1, z: 2, yaw: 0, zone: "funfair" }]);
    expect((await repo.getById(t.id))!).toMatchObject({ locationZone: "garden", pose: { zone: "funfair" } });
    await repo.save({ ...(await repo.getById(t.id))!, order: { ...order, holdUntil: new Date(Date.now() - 1).toISOString() } });
    await savePoses(tdb.db, [{ id: t.id, x: 1, z: 2, yaw: 0, zone: "funfair" }]);
    expect((await repo.getById(t.id))!.locationZone).toBe("funfair");
  });
});

describe("createTwin stamina", () => {
  it("a new twin starts fully rested", async () => {
    const t = await createTwin(tdb.db, { name: "Fresh", appearance: look, role: "villager" });
    expect(t.stamina).toBe(100);
    expect((await new DrizzleTwinRepository(tdb.db).getById(t.id))!.stamina).toBe(100);
  });
});

describe("deleteAllTwins", () => {
  const count = async (table: string) => (await sql().unsafe(`select count(*)::int as n from ${table}`))[0].n;

  it("removes every twin, hidden ones too, with all their data; the owner and the AI settings stay", async () => {
    const me = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    const mom = await createTwin(tdb.db, { name: "Mom", appearance: look, role: "villager" });
    const hidden = await createTwin(tdb.db, { name: "Ann", appearance: look, role: "villager" });
    await deactivateTwin(tdb.db, hidden.id);
    const { ownerId } = await villageInfo(tdb.db);
    await sql().unsafe(`
      insert into memories (twin_id, kind, content) values ('${hidden.id}', 'chat', 'x'), ('${me.id}', 'chat', 'y');
      insert into relationships (from_twin_id, to_twin_id, score) values ('${mom.id}', '${me.id}', 10), ('${me.id}', '${hidden.id}', 20);
      insert into chat_messages (twin_id, role, content) values ('${me.id}', 'owner', 'hi');
      insert into approvals (user_id, twin_id, kind, payload) values ('${ownerId}', '${me.id}', 'social_move', '{}');
      insert into structures (type, zone, built_by_twin_id) values ('bench', 'plaza', '${me.id}');
      insert into projects (type, zone, steps_total) values ('bench', 'plaza', 3);
    `);
    await new DrizzleConversationRepository(tdb.db).add({ zone: "plaza", kind: "chat", twins: twinRefs([me, mom]), lines: [{ speaker: "Memo", text: "hi" }], moment: null });
    await new DrizzleSettingsRepository(tdb.db).save({ provider: "anthropic", model: "m", apiKey: "test-key", baseUrl: null, chattiness: "busy" });
    setQueuedSteps(me.id, [{ zone: "plaza", action: "sit", partner: null, narrative: "x" }]);

    expect(await deleteAllTwins(tdb.db)).toBe(3);

    for (const t of ["twins", "memories", "relationships", "chat_messages", "approvals", "conversations", "structures", "projects"]) {
      expect(await count(t), t).toBe(0);
    }
    expect(queuedTwinIds()).toEqual([]);
    expect(await villageInfo(tdb.db)).toMatchObject({ ownerId, mainTwinId: null, aiConfigured: true, twins: [], livingCount: 0 });
    expect(await new DrizzleSettingsRepository(tdb.db).get()).toMatchObject({ apiKey: "test-key", chattiness: "busy" });
  });

  it("a slow AI answer can't bring a removed twin or its talk back", async () => {
    const me = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    const mom = await createTwin(tdb.db, { name: "Mom", appearance: look, role: "villager" });
    await deleteAllTwins(tdb.db);
    await new DrizzleTwinRepository(tdb.db).save({ ...me, locationZone: "network_hub" });
    const talk = await new DrizzleConversationRepository(tdb.db).add({ zone: null, kind: "chat", twins: twinRefs([me, mom]), lines: [], moment: null });
    expect(talk).toBeNull();
    expect(await count("twins")).toBe(0);
    expect(await count("conversations")).toBe(0);
  });

  it("a new twin can move in afterwards and becomes the main one", async () => {
    await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    await deleteAllTwins(tdb.db);
    const maya = await createTwin(tdb.db, { name: "Maya", appearance: look, role: "main" });
    expect(await villageInfo(tdb.db)).toMatchObject({ mainTwinId: maya.id, livingCount: 1 });
  });

  it("an empty village is fine: nothing to remove", async () => {
    expect(await deleteAllTwins(tdb.db)).toBe(0);
  });

  it("when removing fails, everyone stays and can still be saved", async () => {
    const me = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    await sql().unsafe("alter table conversations rename to conversations_away");
    await expect(deleteAllTwins(tdb.db)).rejects.toThrow();
    await new DrizzleTwinRepository(tdb.db).save({ ...me, name: "Memo 2" });
    expect((await villageInfo(tdb.db)).twins.map((t) => t.name)).toEqual(["Memo 2"]);
  });
});

describe("deleteTwin while an AI answer is on its way", () => {
  it("the answer can't bring the twin back; a talk it had with someone who stays is kept", async () => {
    const me = await createTwin(tdb.db, { name: "Memo", appearance: look, role: "main" });
    const mom = await createTwin(tdb.db, { name: "Mom", appearance: look, role: "villager" });
    await deleteTwin(tdb.db, mom.id);
    await new DrizzleTwinRepository(tdb.db).save(mom);
    expect(await new DrizzleTwinRepository(tdb.db).getById(mom.id)).toBeNull();
    expect(await new DrizzleConversationRepository(tdb.db).add({ zone: null, kind: "chat", twins: twinRefs([me, mom]), lines: [], moment: null })).not.toBeNull();
  });
});
