/**
 * The next-step loop: every time a twin finishes an activity, its AI (or the
 * rules) picks the next one — capped per minute by chattiness, paused while
 * nobody watches.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PLACES, actHoldMs, findAction, kitchenEnergyPhases, type Chattiness, type LlmClient, type OwnerOrder, type TwinCommand } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { applyStep, startNextStepLoop } from "../../src/sim/nextStepLoop.js";
import { claimTwins, releaseTwins } from "../../src/sim/twinLocks.js";
import { queuedSteps, clearQueuedSteps, setQueuedSteps } from "../../src/sim/stepQueue.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";

let tdb: TestDb;
// @ts-expect-error drizzle exposes raw client via session.client
const sql = () => tdb.db.session.client as { unsafe: (q: string) => Promise<Record<string, unknown>[]> };

beforeAll(async () => {
  tdb = await startTestDb();
});
afterAll(async () => {
  await tdb.stop();
});
beforeEach(async () => {
  clearQueuedSteps();
  await sql().unsafe(`delete from memories; delete from relationships; delete from chat_messages; delete from twins; delete from users;`);
});

const T0 = new Date("2026-10-17T12:00:00Z");
/** how many twins fit in the gym (the tests follow the layout, not a fixed number) */
const gymRoom = PLACES.find((p) => p.zone === "gym")!.capacity;

async function addTwin(name: string, opts: { stamina?: number; zone?: string; order?: OwnerOrder | null; main?: boolean; createdSec?: number } = {}): Promise<string> {
  let owner = "null";
  if (opts.main) {
    const [u] = await sql().unsafe(`insert into users (email) values ('${name}@x.com') returning id`);
    owner = `'${u.id}'`;
  }
  const [row] = await sql().unsafe(
    `insert into twins (name, owner_user_id, is_npc, role, location_zone, stamina, owner_order, created_at)
     values ('${name}', ${owner}, ${opts.main ? "false" : "true"}, '${opts.main ? "main" : "villager"}', '${opts.zone ?? "plaza"}',
             ${opts.stamina ?? 100}, ${opts.order ? `'${JSON.stringify(opts.order)}'::jsonb` : "null"},
             '${new Date(T0.getTime() - 3600_000 + (opts.createdSec ?? 0) * 1000).toISOString()}')
     returning id`
  );
  return String(row.id);
}

const order = (zone: string, auto: boolean, minutesLeft = 5): OwnerOrder => ({
  kind: auto ? "act" : "go", zone, targetName: null, label: "busy", auto,
  issuedAt: new Date(T0.getTime() - 60_000).toISOString(),
  holdUntil: new Date(T0.getTime() + minutesLeft * 60_000).toISOString()
});

const step = (zone: string, action: string, partner: string | null = null) =>
  JSON.stringify({ zone, action, partner, narrative: `off to ${zone}` });

/** A fake AI that answers by twin name ("You are <Name>"), else `fallback`. */
function fakeLlm(byName: Record<string, string>, fallback = step("network_hub", "read")): LlmClient & { generate: ReturnType<typeof vi.fn> } {
  return {
    generate: vi.fn(async (prompt: string) => {
      const who = /You are ([^,]+),/.exec(prompt)?.[1] ?? "";
      return byName[who] ?? fallback;
    })
  };
}

function loop(opts: { llm: LlmClient | null; watched?: () => boolean; chattiness?: Chattiness; clock?: { now: Date }; emitWorld?: () => void }) {
  const clock = opts.clock ?? { now: T0 };
  return startNextStepLoop({
    emitWorld: opts.emitWorld ?? (() => {}),
    isWatched: opts.watched ?? (() => true),
    getLlm: async () => opts.llm,
    getChattiness: async () => opts.chattiness ?? "normal",
    db: tdb.db,
    now: () => clock.now,
    random: () => 0.3
  });
}

const twin = async (id: string) => (await new DrizzleTwinRepository(tdb.db).getById(id))!;

describe("startNextStepLoop", () => {
  it("does nothing while nobody is watching (energy frozen)", async () => {
    const id = await addTwin("Memo", { main: true, stamina: 50 });
    const llm = fakeLlm({ Memo: step("pool", "swim") });
    const l = loop({ llm, watched: () => false });
    expect(await l.tick()).toBe(0);
    l.stop();
    expect(llm.generate).not.toHaveBeenCalled();
    expect(await twin(id)).toMatchObject({ stamina: 50, order: null });
  });

  it("a free twin gets its next activity: an auto act order with its energy target, its story for later, one world emit", async () => {
    const id = await addTwin("Memo", { main: true, stamina: 80 });
    const emitWorld = vi.fn();
    const l = loop({ llm: fakeLlm({ Memo: step("pool", "swim") }), emitWorld });
    expect(await l.tick()).toBe(1);
    l.stop();
    const t = await twin(id);
    expect(t.stamina).toBe(80); // energy moves only once the twin is there
    expect(t.order!.energyTo).toBe(68);
    expect(t.locationZone).toBe("pool");
    expect(t.order).toMatchObject({ kind: "act", auto: true, zone: "pool", targetName: null, action: { id: "swim", anim: "swim" } });
    expect(Date.parse(t.order!.holdUntil) - T0.getTime()).toBe(actHoldMs(findAction("swim")!));
    expect(t.order!.story).toEqual({ text: "off to pool" });
    expect(await new DrizzleMemoryRepository(tdb.db).recent(id, 3)).toEqual([]);
    expect(emitWorld).toHaveBeenCalledTimes(1);
  });

  it("sleeping at home aims energy at 100", async () => {
    const id = await addTwin("Memo", { main: true, stamina: 5 });
    const l = loop({ llm: fakeLlm({ Memo: step("home", "sleep") }) });
    await l.tick();
    l.stop();
    expect(await twin(id)).toMatchObject({ stamina: 5, locationZone: "home", order: { energyTo: 100 } });
  });

  it("skips twins busy with an order; the main twin is included when it has no owner order", async () => {
    const owned = await addTwin("Boss", { main: true, order: order("maker_space", false) });
    const auto = await addTwin("Busy", { order: order("gym", true) });
    const free = await addTwin("Free");
    const llm = fakeLlm({});
    const l = loop({ llm });
    expect(await l.tick()).toBe(1);
    l.stop();
    expect((await twin(owned)).order).toMatchObject({ zone: "maker_space", auto: false });
    expect((await twin(auto)).order).toMatchObject({ zone: "gym" });
    expect((await twin(free)).order).toMatchObject({ auto: true }); // a villager: rules, no AI

    await sql().unsafe(`update twins set owner_order = null where id = '${owned}'`);
    const l2 = loop({ llm, clock: { now: new Date(T0.getTime() + 1000) } });
    expect(await l2.tick()).toBe(1);
    l2.stop();
    expect((await twin(owned)).order).toMatchObject({ auto: true });
  });

  it("skips twins another loop is working on right now", async () => {
    const id = await addTwin("Locked");
    claimTwins([id]);
    try {
      const l = loop({ llm: fakeLlm({}) });
      expect(await l.tick()).toBe(0);
      l.stop();
    } finally {
      releaseTwins([id]);
    }
  });

  it("only the player's twin plans with AI; every other twin follows the rules (my twin first)", async () => {
    const villagers = [];
    for (let i = 0; i < 5; i++) villagers.push(await addTwin(`T${i}`, { createdSec: i }));
    const me = await addTwin("Memo", { main: true, createdSec: 9 });
    const llm = fakeLlm({ Memo: step("cinema", "watch_movie") });
    const l = loop({ llm, chattiness: "calm" });
    expect(await l.tick()).toBe(6);
    l.stop();
    expect(llm.generate).toHaveBeenCalledTimes(1);
    expect(String(llm.generate.mock.calls[0][0])).toMatch(/You are Memo,/);
    expect((await twin(me)).order!.zone).toBe("cinema");
    for (const id of villagers) expect((await twin(id)).order).toMatchObject({ auto: true });
  });

  it("a failed AI call still moves the twin (rule-based step)", async () => {
    const id = await addTwin("Memo", { main: true, stamina: 90 });
    const l = loop({ llm: { generate: async () => { throw new Error("boom"); } } });
    expect(await l.tick()).toBe(1);
    l.stop();
    expect((await twin(id)).order).toMatchObject({ kind: "act", auto: true });
  });

  it("without an AI every free twin follows the rules", async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(await addTwin(`R${i}`, { createdSec: i }));
    const l = loop({ llm: null, chattiness: "calm" });
    expect(await l.tick()).toBe(5);
    l.stop();
    for (const id of ids) expect((await twin(id)).order).toMatchObject({ auto: true });
  });

  it("a full place is never chosen (5th rider goes elsewhere)", async () => {
    for (let i = 0; i < 4; i++) await addTwin(`Rider${i}`, { order: order("funfair", true) });
    const id = await addTwin("Late", { main: true });
    const l = loop({ llm: fakeLlm({ Late: step("funfair", "ride_coaster") }) });
    await l.tick();
    l.stop();
    expect((await twin(id)).order!.zone).not.toBe("funfair");
  });

  it("two twins in one tick can't overfill a place", async () => {
    for (let i = 0; i < gymRoom - 1; i++) await addTwin(`Lifter${i}`, { order: order("gym", true) });
    const a = await addTwin("A", { main: true, createdSec: 1 });
    const b = await addTwin("B", { createdSec: 2 });
    const l = loop({ llm: fakeLlm({}, step("gym", "work_out")) });
    expect(await l.tick()).toBe(2);
    l.stop();
    const zones = [(await twin(a)).order!.zone, (await twin(b)).order!.zone];
    expect(zones.filter((z) => z === "gym")).toHaveLength(1);
  });

  it("a tired twin's tiring choice becomes rest", async () => {
    const id = await addTwin("Memo", { main: true, stamina: 8 });
    const l = loop({ llm: fakeLlm({ Memo: step("gym", "work_out") }) });
    await l.tick();
    l.stop();
    expect(await twin(id)).toMatchObject({ locationZone: "home", stamina: 8, order: { energyTo: 100 } });
  });

  it("an invited partner who likes the twin comes along: both go, both will spend energy", async () => {
    const memo = await addTwin("Memo", { main: true, stamina: 80, createdSec: 1 });
    const sena = await addTwin("Sena", { stamina: 60, createdSec: 2 });
    await sql().unsafe(`insert into relationships (from_twin_id, to_twin_id, score) values ('${sena}', '${memo}', 20)`);
    const l = loop({ llm: fakeLlm({ Memo: step("cinema", "watch_movie", "Sena") }) });
    await l.tick();
    l.stop();
    expect(await twin(memo)).toMatchObject({ stamina: 80, locationZone: "cinema", order: { auto: true, zone: "cinema", targetName: "Sena", action: { id: "watch_movie" }, energyTo: 77 } });
    expect(await twin(sena)).toMatchObject({ stamina: 60, locationZone: "cinema", order: { auto: true, zone: "cinema", targetName: "Memo", action: { id: "watch_movie" }, energyTo: 57 } });
    expect((await twin(sena)).order!.story).toEqual({ text: "Sena joined Memo to watch a movie." });
  });

  it("a cook step: the dish rides on the order with the kitchen's energy phases; the partner cooks the same dish", async () => {
    const memo = await addTwin("Memo", { main: true, stamina: 80, createdSec: 1 });
    const sena = await addTwin("Sena", { stamina: 60, createdSec: 2 });
    await sql().unsafe(`insert into relationships (from_twin_id, to_twin_id, score) values ('${sena}', '${memo}', 20)`);
    const cook = JSON.stringify({ zone: "kitchen", action: "cook", dish: "pasta", partner: "Sena", narrative: "pasta night" });
    const l = loop({ llm: fakeLlm({ Memo: cook }) });
    await l.tick();
    l.stop();
    for (const [id, other] of [[memo, "Sena"], [sena, "Memo"]] as const) {
      const t = await twin(id);
      expect(t).toMatchObject({ locationZone: "kitchen", order: { zone: "kitchen", targetName: other, action: { id: "cook", dish: { name: "pasta", look: "pasta" } } } });
      expect(t.order!.energyPhases).toEqual(kitchenEnergyPhases("pasta"));
      expect(t.order!.energyTo ?? null).toBeNull();
      expect(Date.parse(t.order!.holdUntil) - T0.getTime()).toBe(actHoldMs(findAction("cook")!));
    }
  });

  it("a tired twin who planned to cook goes home to sleep instead", async () => {
    const id = await addTwin("Memo", { main: true, stamina: 15 });
    const l = loop({ llm: fakeLlm({ Memo: JSON.stringify({ zone: "kitchen", action: "cook", dish: "pasta", partner: null, narrative: "x" }) }) });
    await l.tick();
    l.stop();
    expect((await twin(id)).order).toMatchObject({ zone: "home", action: { id: "sleep" }, energyTo: 100 });
  });

  it("a partner who refuses stays out of it: the twin goes alone and remembers the no", async () => {
    const memo = await addTwin("Memo", { main: true, createdSec: 1 });
    const sena = await addTwin("Sena", { createdSec: 2 });
    await sql().unsafe(`insert into relationships (from_twin_id, to_twin_id, score) values ('${sena}', '${memo}', -50)`);
    const l = loop({ llm: fakeLlm({ Memo: step("cinema", "watch_movie", "Sena") }) });
    await l.tick();
    l.stop();
    expect((await twin(memo)).order).toMatchObject({ zone: "cinema", targetName: null });
    expect((await twin(sena)).order?.zone).not.toBe("cinema");
    const mem = await new DrizzleMemoryRepository(tdb.db).recent(memo, 3);
    expect(mem.some((m) => m.kind === "act" && /Sena/.test(m.content) && /no/i.test(m.content))).toBe(true);
  });
});

describe("to-do list mode: one AI call plans several activities", () => {
  const plan = (...steps: [string, string][]) => `[${steps.map(([z, a]) => step(z, a)).join(",")}]`;
  const after = (clock: { now: Date }, ms: number) => { clock.now = new Date(clock.now.getTime() + ms + 1000); };

  it("one AI call → 3 activities in a row; the 4th triggers the second call", async () => {
    const id = await addTwin("Memo", { main: true });
    const llm = fakeLlm({ Memo: plan(["pool", "swim"], ["maker_space", "eat"], ["cinema", "watch_movie"]) });
    const clock = { now: T0 };
    const l = loop({ llm, clock });
    expect(await l.tick()).toBe(1);
    expect((await twin(id)).order!.zone).toBe("pool");
    expect(queuedSteps(id).map((s) => s.zone)).toEqual(["maker_space", "cinema"]);
    expect(await l.tick()).toBe(0); // still swimming

    after(clock, actHoldMs(findAction("swim")!));
    expect(await l.tick()).toBe(1);
    expect((await twin(id)).order!.zone).toBe("maker_space");
    after(clock, actHoldMs(findAction("eat")!));
    await l.tick();
    expect((await twin(id)).order!.zone).toBe("cinema");
    expect(llm.generate).toHaveBeenCalledTimes(1);

    after(clock, actHoldMs(findAction("watch_movie")!));
    await l.tick();
    l.stop();
    expect(llm.generate).toHaveBeenCalledTimes(2);
    // each finished activity counted from a walk guess (nobody reported arrivals); the 4th just started.
    // The meal at the café gives only +4 (+1 per 15 s for 70 s), the swim −12, the movie −3.
    expect((await twin(id)).stamina).toBe(100 - 12 + 4 - 3);
  });

  it("villagers with queued steps and without: no AI call at all", async () => {
    const fresh = [];
    for (let i = 0; i < 4; i++) fresh.push(await addTwin(`New${i}`, { createdSec: i }));
    const planned = [];
    for (let i = 0; i < 2; i++) {
      const id = await addTwin(`Planned${i}`, { createdSec: 10 + i });
      setQueuedSteps(id, [{ zone: "cinema", action: "watch_movie", partner: null, narrative: "movie" }]);
      planned.push(id);
    }
    const llm = fakeLlm({}, plan(["event_space", "sit"], ["network_hub", "read"]));
    const l = loop({ llm, chattiness: "calm" });
    expect(await l.tick()).toBe(6);
    l.stop();
    expect(llm.generate).not.toHaveBeenCalled();
    for (const id of planned) expect((await twin(id)).order!.zone).toBe("cinema");
    for (const id of fresh) expect((await twin(id)).order).toMatchObject({ auto: true });
  });

  it("a tired twin drops its queue: rest now, and the next plan sees the new energy", async () => {
    const id = await addTwin("Memo", { main: true });
    const llm = fakeLlm({ Memo: plan(["pool", "swim"], ["gym", "work_out"], ["cinema", "watch_movie"]) });
    const clock = { now: T0 };
    const l = loop({ llm, clock });
    await l.tick();
    await sql().unsafe(`update twins set stamina = 15, owner_order = owner_order - 'energyTo' where id = '${id}'`);
    after(clock, actHoldMs(findAction("swim")!));
    await l.tick();
    const t = await twin(id);
    expect(t.order).toMatchObject({ zone: "home", action: { id: "sleep" }, energyTo: 100 });
    expect(queuedSteps(id)).toEqual([]);
    after(clock, 200_000);
    await l.tick();
    l.stop();
    expect(llm.generate).toHaveBeenCalledTimes(2);
  });

  it("a full place is skipped: the twin moves on to the next planned step", async () => {
    const id = await addTwin("Memo", { main: true, createdSec: 0 });
    const llm = fakeLlm({ Memo: plan(["pool", "swim"], ["gym", "work_out"], ["cinema", "watch_movie"]) });
    const clock = { now: T0 };
    const l = loop({ llm, clock });
    await l.tick();
    after(clock, actHoldMs(findAction("swim")!));
    const busy = { ...order("gym", true), holdUntil: new Date(clock.now.getTime() + 600_000).toISOString() };
    for (let i = 0; i < gymRoom; i++) await addTwin(`Lifter${i}`, { order: busy, createdSec: 10 + i });
    await l.tick();
    l.stop();
    expect((await twin(id)).order!.zone).toBe("cinema");
    expect(llm.generate).toHaveBeenCalledTimes(1);
  });

  it("an owner order clears the queue", async () => {
    const id = await addTwin("Memo", { main: true });
    const llm = fakeLlm({ Memo: plan(["pool", "swim"], ["gym", "work_out"]) });
    const clock = { now: T0 };
    const l = loop({ llm, clock });
    await l.tick();
    expect(queuedSteps(id)).toHaveLength(1);
    await sql().unsafe(`update twins set owner_order = '${JSON.stringify({ ...order("plaza", false), holdUntil: new Date(T0.getTime() + 600_000).toISOString() })}'::jsonb where id = '${id}'`);
    await l.tick();
    l.stop();
    expect(queuedSteps(id)).toEqual([]);
  });
});

describe("orders waiting behind another one", () => {
  const done = (next: TwinCommand[]): OwnerOrder => ({ ...order("library", false, -1), next });
  const orderOf = async (id: string) => (await new DrizzleTwinRepository(tdb.db).getById(id))!.order;

  it("when the first is over the next starts, as the player's own order", async () => {
    const id = await addTwin("Memo", { main: true, order: done([{ type: "go", zone: "garden" }, { type: "go", zone: "pool" }]) });
    const llm = fakeLlm({});
    expect(await loop({ llm }).tick()).toBe(1);
    expect(await orderOf(id)).toMatchObject({ kind: "go", zone: "garden", next: [{ type: "go", zone: "pool" }] });
    expect((await orderOf(id))!.auto).toBeUndefined();
    expect(llm.generate).not.toHaveBeenCalled();
  });
  it("a waiting talk is handed over to start on arrival", async () => {
    await addTwin("Memo", { main: true, order: done([{ type: "talk_to", targetName: "Ravi", message: "dinner" }]) });
    const ravi = await addTwin("Ravi", { order: order("pool", true) });
    const onTalk = vi.fn();
    const l = startNextStepLoop({ emitWorld: () => {}, isWatched: () => true, getLlm: async () => null, getChattiness: async () => "calm", db: tdb.db, now: () => T0, onTalk });
    await l.tick();
    l.stop();
    expect(onTalk).toHaveBeenCalledWith(expect.any(String), { targetId: ravi, kind: "talk" });
  });
  it("one that can't be done is skipped", async () => {
    const id = await addTwin("Memo", { main: true, order: done([{ type: "talk_to", targetName: "Nobody" }, { type: "go", zone: "garden" }]) });
    await loop({ llm: null }).tick();
    expect(await orderOf(id)).toMatchObject({ kind: "go", zone: "garden" });
  });
});

describe("the story waits for the end", () => {
  const plan = (narrative: string, partner: string | null = null) => JSON.stringify([{ zone: "pool", action: "swim", partner, narrative }]);
  const storyOf = async (narrative: string, partner: string | null = null) => {
    const id = await addTwin("Memo", { main: true });
    await addTwin("Grace Lee", { zone: "gym", order: order("gym", true) });
    if (partner) await addTwin(partner);
    await loop({ llm: fakeLlm({ Memo: plan(narrative, partner) }) }).tick();
    expect(await new DrizzleMemoryRepository(tdb.db).recent(id, 5)).toEqual([]);
    return (await new DrizzleTwinRepository(tdb.db).getById(id))!.order?.story?.text;
  };
  it("planning an activity tells nothing yet; the story travels with it", async () => {
    expect(await storyOf("Memo glided through the cool water.")).toBe("Memo glided through the cool water.");
  });
  it("a story that names someone who isn't coming is replaced by a plain one", async () => {
    expect(await storyOf("Memo swam laps with Grace, laughing.")).toBe("Memo went to the pool to swim.");
  });
  it("a plain cooking story names the dish that is really cooked", async () => {
    const id = await addTwin("Cook", { stamina: 90 });
    const t = (await new DrizzleTwinRepository(tdb.db).getById(id))!;
    const plain = { zone: "kitchen" as const, action: "cook", partner: null, narrative: "Cook went to the kitchen to cook a meal.", dish: { name: "salad", look: "salad" as const } };
    expect((await applyStep(tdb.db, t, plain, T0)).order?.story?.text).toBe("Cook went to the kitchen to cook salad.");
  });
  it("the partner who does come may be in it", async () => {
    expect(await storyOf("Memo and Aiko raced to the far wall.", "Aiko")).toBe("Memo and Aiko raced to the far wall.");
  });
});
