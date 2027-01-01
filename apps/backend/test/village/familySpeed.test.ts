import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REAL_TIME, familyRoleOf, liveStamina, type Twin } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { ensureTables } from "../../src/db/ensureTables.js";
import { DrizzleFamilyRepository } from "../../src/db/familyRepository.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleRelationshipRepository } from "../../src/db/relationshipRepository.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";
import { createTwin, deleteAllTwins, deleteTwin, removeFamily, setFamily, villageInfo } from "../../src/village/village.js";
import { loadClock, setVillageSpeed } from "../../src/village/speed.js";
import { currentClock, setClock } from "../../src/sim/villageTime.js";
import { twinDetail } from "../../src/api/twinDetail.js";
import { runDay } from "../../src/sim/runDay.js";
import { arrive } from "../../src/sim/arrival.js";
import { endingOf } from "../../src/sim/story.js";
import { talkOnArrival } from "../../src/sim/orderedTalk.js";

let t: TestDb;
beforeAll(async () => { t = await startTestDb(); });
afterAll(async () => { await t?.stop(); });
beforeEach(async () => { setClock(REAL_TIME); await deleteAllTwins(t.db); });

const look = { gender: "female" } as never;
const make = (name: string, role: "main" | "villager" = "villager") => createTwin(t.db, { name, role, appearance: look });
const repo = () => new DrizzleTwinRepository(t.db);

describe("family links in the village", () => {
  it("are saved once, read from both sides, and can be changed and removed", async () => {
    const [mom, me] = [await make("Nermin"), await make("Deniz", "main")];
    await setFamily(t.db, { twinId: mom.id, relativeId: me.id, role: "mother", back: "son" });
    let { family } = await villageInfo(t.db);
    expect(familyRoleOf(family, mom.id, me.id)).toBe("mother");
    expect(familyRoleOf(family, me.id, mom.id)).toBe("son");
    // edited from the other side: still one link
    await setFamily(t.db, { twinId: me.id, relativeId: mom.id, role: "niece", back: "aunt" });
    family = (await villageInfo(t.db)).family;
    expect(family).toHaveLength(1);
    expect(familyRoleOf(family, mom.id, me.id)).toBe("aunt");
    await removeFamily(t.db, mom.id, me.id);
    expect((await villageInfo(t.db)).family).toEqual([]);
  });
  it("refuses links that make no sense", async () => {
    const [a, b] = [await make("A"), await make("B")];
    await expect(setFamily(t.db, { twinId: a.id, relativeId: b.id, role: "mother", back: "mother" })).rejects.toThrow();
    await expect(setFamily(t.db, { twinId: a.id, relativeId: b.id, role: "friend", back: "friend" })).rejects.toThrow();
    await expect(setFamily(t.db, { twinId: a.id, relativeId: a.id, role: "sister", back: "sister" })).rejects.toThrow();
    await expect(setFamily(t.db, { twinId: a.id, relativeId: "nobody", role: "sister", back: "sister" })).rejects.toThrow();
  });
  it("go with the twin, one or all", async () => {
    const [a, b, c] = [await make("A"), await make("B"), await make("C")];
    await setFamily(t.db, { twinId: a.id, relativeId: b.id, role: "sister", back: "sister" });
    await setFamily(t.db, { twinId: b.id, relativeId: c.id, role: "cousin", back: "cousin" });
    await deleteTwin(t.db, a.id);
    expect(await new DrizzleFamilyRepository(t.db).listAll()).toHaveLength(1);
    await deleteAllTwins(t.db);
    expect(await new DrizzleFamilyRepository(t.db).listAll()).toEqual([]);
  });
  it("adding the tables twice changes nothing", async () => {
    const [a, b] = [await make("A"), await make("B")];
    await setFamily(t.db, { twinId: a.id, relativeId: b.id, role: "sister", back: "sister" });
    await ensureTables(t.db);
    expect(await new DrizzleFamilyRepository(t.db).listAll()).toHaveLength(1);
  });
  it("the card shows a relative with no feelings yet, and never as a friend", async () => {
    const [mom, me] = [await make("Nermin"), await make("Deniz")];
    await setFamily(t.db, { twinId: mom.id, relativeId: me.id, role: "mother", back: "son" });
    expect((await twinDetail(me.id, null, t.db))!.relationships).toEqual([{ id: mom.id, name: "Nermin", label: "okay", score: 0, family: "mother" }]);
    await new DrizzleRelationshipRepository(t.db).applyDelta(mom.id, me.id, 40);
    expect((await twinDetail(mom.id, null, t.db))!.relationships).toEqual([{ id: me.id, name: "Deniz", label: "warm", score: 40, family: "son" }]);
  });
  it("reaches the AI in a real talk, and the change of feeling it leaves names no friend", async () => {
    const [mom, me] = [await make("Nermin"), await make("Deniz")];
    await setFamily(t.db, { twinId: mom.id, relativeId: me.id, role: "mother", back: "son" });
    await new DrizzleRelationshipRepository(t.db).applyDelta(me.id, mom.id, 20);
    const prompts: string[] = [];
    const llm = {
      generate: async (p: string) => {
        prompts.push(p);
        return p.includes("Choose ONE action")
          ? JSON.stringify({ verb: "chat", target: "Nermin", narrative: "x" })
          : JSON.stringify({ lines: [{ speaker: "Deniz", text: "Hi Mom" }, { speaker: "Nermin", text: "Hi son" }], deltaAtoB: 10, deltaBtoA: 2, moment: null });
      }
    };
    await runDay(llm, { db: t.db, onlyTwinIds: [me.id], beats: 1 });
    await talkOnArrival(me.id, mom.id, llm, t.db);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toMatch(/- Nermin: your mother/);
    for (const p of prompts.slice(1)) expect(p).toMatch(/They are family: (?=.*Nermin is Deniz's mother)(?=.*Deniz is Nermin's son)/);
    const told = (await new DrizzleMemoryRepository(t.db).recent(me.id, 20)).map((m) => m.content);
    expect(told).toContain("Deniz now feels warm toward Nermin, Deniz's mother.");
    expect(told.join(" ")).not.toMatch(/as a (friend|close friend)/);
  });
});

describe("village speed", () => {
  const swim = (now: number, arrivedAgo: number | null): Twin["order"] => ({
    kind: "act", auto: true, zone: "pool", targetName: null, label: "swim", issuedAt: new Date(now - 40_000).toISOString(),
    holdUntil: new Date(now + 90_000).toISOString(), energyTo: 60,
    ...(arrivedAgo === null ? {} : { arrivedAt: new Date(now - arrivedAgo).toISOString() })
  });
  it("is saved and comes back after a restart", async () => {
    const now = new Date();
    await setVillageSpeed(t.db, 1.5, now);
    const clock = currentClock();
    expect(clock.speed).toBe(1.5);
    setClock(REAL_TIME);
    await loadClock(t.db);
    expect(currentClock()).toEqual(clock);
    await expect(setVillageSpeed(t.db, 2 as never, now)).rejects.toThrow();
  });
  it("shortens what every twin is doing, and keeps the energy and the order", async () => {
    const now = new Date();
    const a = await make("A");
    await repo().save({ ...a, stamina: 80, order: swim(now.getTime(), 30_000) });
    await setVillageSpeed(t.db, 1.5, now);
    const after = (await repo().getById(a.id))!;
    expect(Date.parse(after.order!.holdUntil) - now.getTime()).toBe(60_000);
    expect(liveStamina(80, after.order, now)).toBe(75);
    expect(after.order!.issuedAt).toBe(swim(now.getTime(), null)!.issuedAt);
  });
  it("new orders are made for the speed when they are saved, a talk's walk isn't", async () => {
    const now = new Date();
    await setVillageSpeed(t.db, 1.5, now);
    const a = await make("A");
    const o = { ...swim(now.getTime(), null)!, issuedAt: now.toISOString() };
    await repo().save({ ...a, order: o });
    const saved = (await repo().getById(a.id))!.order!;
    expect([saved.pace, Date.parse(saved.holdUntil) - now.getTime()]).toEqual([1.5, 60_000]);
    await repo().save({ ...a, order: saved });
    expect((await repo().getById(a.id))!.order).toEqual(saved);
    await repo().save({ ...a, order: { ...o, kind: "talk_to", energyTo: null } });
    expect(Date.parse((await repo().getById(a.id))!.order!.holdUntil) - now.getTime()).toBe(90_000);
  });
  it("sleep and the end of an activity count with the speed", async () => {
    const now = new Date();
    const bed: Twin = { ...(await make("A")), stamina: 50, order: { ...swim(now.getTime(), null)!, zone: "home", energyTo: 100, pace: 2, holdUntil: new Date(now.getTime() + 1000).toISOString() } };
    // 50 points at 4 s each = 200 s, at 2x 100 s
    expect(Date.parse(arrive(bed, bed.order!.issuedAt, now)!.order!.holdUntil) - now.getTime()).toBe(100_000);
    const action = { id: "swim", label: "swim", emoji: "", anim: "swim" as const, seconds: 90, place: "pool", targetName: null };
    const done = { ...swim(now.getTime(), 46_000)!, action, pace: 2 };
    expect(endingOf(done, now)).toBe("done");
    expect(endingOf({ ...done, pace: 1 }, now)).toBe("left early");
  });
});
