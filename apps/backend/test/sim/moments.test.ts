import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { LlmClient, OwnerOrder } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { TalkScheduler } from "../../src/sim/orderedTalk.js";
import { MOMENT_TALK_HOLD_MS, endWalk, runMainMoment, runOthersMoment, sendToTalk, type MomentDeps } from "../../src/sim/moments.js";
import { clearQueuedSteps, queuedSteps, setQueuedSteps } from "../../src/sim/stepQueue.js";

let tdb: TestDb;
// @ts-expect-error drizzle exposes raw client via session.client
const sql = () => tdb.db.session.client as { unsafe: (q: string) => Promise<Record<string, unknown>[]> };

beforeAll(async () => { tdb = await startTestDb(); });
afterAll(async () => { await tdb.stop(); });
beforeEach(async () => {
  clearQueuedSteps();
  await sql().unsafe(`delete from memories; delete from relationships; delete from twins; delete from users;`);
});

const T0 = new Date("2026-10-24T12:00:00Z");
const LLM: LlmClient = { generate: async () => "" };

async function addTwin(name: string, opts: { main?: boolean; zone?: string; stamina?: number; order?: OwnerOrder; createdSec?: number } = {}): Promise<string> {
  let owner = "null";
  if (opts.main) {
    const [u] = await sql().unsafe(`insert into users (email) values ('${name}@x.com') returning id`);
    owner = `'${u.id}'`;
  }
  const [row] = await sql().unsafe(
    `insert into twins (name, owner_user_id, is_npc, role, location_zone, stamina, owner_order, created_at)
     values ('${name}', ${owner}, ${opts.main ? "false" : "true"}, '${opts.main ? "main" : "villager"}', '${opts.zone ?? "plaza"}',
             ${opts.stamina ?? 90}, ${opts.order ? `'${JSON.stringify(opts.order)}'::jsonb` : "null"},
             '${new Date(T0.getTime() - 3600_000 + (opts.createdSec ?? 0) * 1000).toISOString()}')
     returning id`
  );
  return String(row.id);
}
const twin = async (id: string) => (await new DrizzleTwinRepository(tdb.db).getById(id))!;
const playerOrder: OwnerOrder = {
  kind: "go", zone: "gym", targetName: null, label: "Heading to THE GYM",
  issuedAt: T0.toISOString(), holdUntil: new Date(T0.getTime() + 600_000).toISOString()
};

function deps(over: Partial<MomentDeps> = {}) {
  const talks = new TalkScheduler(() => {}, 1e9);
  const schedule = vi.spyOn(talks, "schedule");
  const start = vi.fn(async () => true);
  const runBeat = vi.fn(async () => {});
  const d: MomentDeps = {
    db: tdb.db, llm: LLM, now: () => T0, random: () => 0, talks,
    invitations: { canOpen: () => true, mainInvitable: () => true, showing: () => false, start },
    inTalk: () => false, runBeat, ...over
  };
  return { d, schedule, start, runBeat };
}

describe("sendToTalk", () => {
  it("the actor walks over with an automatic talk_to order and the talk waits for its arrival", async () => {
    const a = await addTwin("Sena");
    const b = await addTwin("Ravi", { zone: "cinema" });
    setQueuedSteps(a, [{ zone: "pool", action: "swim", partner: null, narrative: "x" }]);
    const { d, schedule } = deps();
    await sendToTalk(tdb.db, await twin(a), await twin(b), { targetId: b, kind: "persuade", goal: null }, d.talks, T0);
    expect(await twin(a)).toMatchObject({
      locationZone: "cinema",
      order: { kind: "talk_to", auto: true, zone: "cinema", targetName: "Ravi", label: "Going to talk to Ravi" }
    });
    expect(Date.parse((await twin(a)).order!.holdUntil) - T0.getTime()).toBe(MOMENT_TALK_HOLD_MS);
    expect(schedule).toHaveBeenCalledWith(a, { targetId: b, kind: "persuade", goal: null });
    expect(queuedSteps(a)).toEqual([]);
  });
});

describe("runOthersMoment", () => {
  it("conversation: two other twins (never the player's), the talk waits for arrival", async () => {
    await addTwin("Me", { main: true });
    const a = await addTwin("Sena", { createdSec: 1 });
    const b = await addTwin("Ravi", { createdSec: 2 });
    const { d, schedule } = deps();
    expect(await runOthersMoment("conversation", d)).toBe("conversation");
    expect(schedule).toHaveBeenCalledTimes(1);
    const [actor, talk] = schedule.mock.calls[0];
    expect([a, b]).toContain(actor);
    expect(talk).toMatchObject({ kind: "talk", targetId: actor === a ? b : a });
  });

  it("persuasion: the actor will try to convince the other (it picks the goal itself)", async () => {
    await addTwin("Sena", { createdSec: 1 });
    await addTwin("Ravi", { createdSec: 2 });
    const { d, schedule } = deps();
    expect(await runOthersMoment("persuasion", d)).toBe("persuasion");
    expect(schedule.mock.calls[0][1]).toMatchObject({ kind: "persuade", goal: null });
  });

  it("nobody to pair with → nothing happens", async () => {
    await addTwin("Me", { main: true });
    await addTwin("Sena");
    const { d, schedule } = deps();
    expect(await runOthersMoment("conversation", d)).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("asleep, player-ordered or cooking twins don't start one", async () => {
    const sleep: OwnerOrder = { kind: "act", auto: true, zone: "home", targetName: null, label: "sleep", issuedAt: T0.toISOString(), holdUntil: new Date(T0.getTime() + 60_000).toISOString(), action: { id: "sleep", label: "sleep", emoji: "😴", anim: "sleep", seconds: 60, place: "home", targetName: null } as OwnerOrder["action"] };
    await addTwin("Sleepy", { zone: "home", order: sleep });
    await addTwin("Bossed", { order: playerOrder });
    const { d } = deps();
    expect(await runOthersMoment("conversation", d)).toBeNull();
  });

  it("invitation: 2 out of 3 times a card for my twin; when no card may open, a conversation instead", async () => {
    await addTwin("Me", { main: true });
    await addTwin("Sena", { createdSec: 1 });
    await addTwin("Ravi", { createdSec: 2 });
    const first = deps();
    expect(await runOthersMoment("invitation", first.d)).toBe("invitation");
    expect(first.start).toHaveBeenCalledTimes(1);

    const closed = deps({ invitations: { canOpen: () => false, mainInvitable: () => true, showing: () => false, start: vi.fn(async () => true) } });
    expect(await runOthersMoment("invitation", closed.d)).toBe("conversation");
    expect(closed.d.invitations.start).not.toHaveBeenCalled();
  });

  it("invitation, the other third: someone comes to convince my twin, and I decide with the card", async () => {
    const me = await addTwin("Me", { main: true });
    await addTwin("Sena", { createdSec: 1 });
    const { d, schedule, start } = deps({ random: () => 0.9 });
    expect(await runOthersMoment("invitation", d)).toBe("invitation");
    expect(start).not.toHaveBeenCalled();
    expect(schedule.mock.calls[0][1]).toMatchObject({ kind: "persuade", targetId: me, goal: null, ownerDecides: true });
  });

  it("bigmove: one other twin takes a drama beat, nudged toward a big move", async () => {
    await addTwin("Me", { main: true });
    const a = await addTwin("Sena");
    const { d, runBeat } = deps();
    expect(await runOthersMoment("bigmove", d)).toBe("bigmove");
    expect(runBeat).toHaveBeenCalledWith([a], true);
  });
});

describe("runMainMoment: my twin starts things by itself", () => {
  it("talk: walks to someone it likes", async () => {
    const me = await addTwin("Me", { main: true });
    const liked = await addTwin("Sena", { createdSec: 1 });
    const disliked = await addTwin("Ravi", { createdSec: 2 });
    await sql().unsafe(`insert into relationships (from_twin_id, to_twin_id, score) values ('${me}', '${liked}', 30), ('${me}', '${disliked}', -10)`);
    const { d, schedule } = deps();
    expect(await runMainMoment("talk", d)).toBe("talk");
    expect(schedule).toHaveBeenCalledWith(me, { targetId: liked, kind: "talk" });
  });

  it("persuade: tries to convince someone of something it wants", async () => {
    const me = await addTwin("Me", { main: true });
    await addTwin("Sena");
    const { d, schedule } = deps();
    expect(await runMainMoment("persuade", d)).toBe("persuade");
    expect(schedule.mock.calls[0]).toEqual([me, expect.objectContaining({ kind: "persuade", goal: null })]);
  });

  it("never while following my order, in a talk, or cooking", async () => {
    await addTwin("Me", { main: true, order: playerOrder });
    await addTwin("Sena");
    const { d, schedule } = deps();
    expect(await runMainMoment("persuade", d)).toBeNull();
    expect(schedule).not.toHaveBeenCalled();

    await sql().unsafe(`update twins set owner_order = null where role = 'main'`);
    expect(await runMainMoment("talk", deps({ inTalk: () => true }).d)).toBeNull();

    const cook = { kind: "act", auto: true, zone: "kitchen", targetName: null, label: "cook pasta", issuedAt: T0.toISOString(), holdUntil: new Date(T0.getTime() + 60_000).toISOString(), action: { id: "cook", label: "cook pasta", emoji: "🍳", anim: "chop", seconds: 125, place: "kitchen", targetName: null } };
    await sql().unsafe(`update twins set owner_order = '${JSON.stringify(cook)}'::jsonb where role = 'main'`);
    expect(await runMainMoment("talk", deps().d)).toBeNull();
  });

  it("nothing of its own while a card waits for my answer (found by the final review)", async () => {
    await addTwin("Me", { main: true });
    await addTwin("Sena");
    const { d, schedule } = deps();
    d.invitations = { ...d.invitations, showing: () => true };
    expect(await runMainMoment("talk", d)).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("endWalk: a twin sent to talk is free again; other orders stay", async () => {
    const a = await addTwin("Sena");
    const b = await addTwin("Ravi");
    const { d } = deps();
    await sendToTalk(tdb.db, await twin(a), await twin(b), { targetId: b, kind: "talk" }, d.talks, T0);
    await endWalk(tdb.db, a, T0);
    expect((await twin(a)).order).toBeNull();
    const ordered = await addTwin("Omar", { order: playerOrder });
    await endWalk(tdb.db, ordered, T0);
    expect((await twin(ordered)).order).toMatchObject({ kind: "go" });
  });

  it("beat: a normal turn (a big move still asks me first)", async () => {
    const me = await addTwin("Me", { main: true });
    const { d, runBeat } = deps();
    expect(await runMainMoment("beat", d)).toBe("beat");
    expect(runBeat).toHaveBeenCalledWith([me], false);
  });
});
