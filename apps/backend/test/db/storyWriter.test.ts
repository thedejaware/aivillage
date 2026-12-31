/**
 * Recent Life tells what really happened: the story of an activity is saved when
 * the activity ends, and says how it ended.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { resolveAction, type OwnerOrder, type Twin } from "@aivillage/shared";
import { startTestDb, type TestDb } from "./helpers.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { plainStory } from "../../src/sim/story.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";

let tdb: TestDb;
let repo: DrizzleTwinRepository;
let memo: string;
let sena: string;
type Client = { unsafe: (q: string) => Promise<{ id: string }[]> };

beforeAll(async () => {
  tdb = await startTestDb();
  repo = new DrizzleTwinRepository(tdb.db);
});
afterAll(async () => { await tdb.stop(); });
beforeEach(async () => {
  // @ts-expect-error drizzle exposes raw client via session.client
  const c = tdb.db.session.client as Client;
  await c.unsafe(`delete from memories; delete from twins`);
  [memo, sena] = (await c.unsafe(`insert into twins (name, is_npc) values ('Memo', false), ('Sena', true) returning id`)).map((r) => r.id);
});

const T0 = Date.parse("2026-12-31T12:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000);
/** An activity given at 0 s, held until `until`; `arrived` = seconds after which it got there. */
const act = (action: string, zone: string, until: number, arrived: number | null, extra: Partial<OwnerOrder> = {}): OwnerOrder => {
  const res = resolveAction({ action, target: extra.targetName });
  if (!res.ok) throw new Error("bad test action");
  return {
    kind: "act", auto: true, zone, targetName: null, label: res.action.label, action: res.action,
    issuedAt: at(0).toISOString(), holdUntil: at(until).toISOString(), ...(arrived === null ? {} : { arrivedAt: at(arrived).toISOString() }),
    story: { text: "THE STORY" }, ...extra
  };
};
const go = (s: number): OwnerOrder => ({ kind: "go", zone: "garden", targetName: null, label: "Heading to THE GARDEN", issuedAt: at(s).toISOString(), holdUntil: at(s + 600).toISOString() });
const twin = async (id: string): Promise<Twin> => (await repo.getById(id))!;
const give = async (id: string, order: OwnerOrder | null) => repo.save({ ...(await twin(id)), order });
const told = async (id: string) => (await new DrizzleMemoryRepository(tdb.db).recent(id, 10)).map((m) => m.content);

describe("the story of an activity", () => {
  it("nothing is told while it is still going on", async () => {
    await give(memo, act("sleep", "home", 300, 20));
    await repo.save({ ...(await twin(memo)), stamina: 60 }); // any other save meanwhile
    expect(await told(memo)).toEqual([]);
  });
  it("finished: the whole story, once, at the time it ended", async () => {
    await give(memo, act("sleep", "home", 300, 20));
    await give(memo, go(400));
    await give(memo, null);
    expect(await told(memo)).toEqual(["THE STORY"]);
    expect((await new DrizzleMemoryRepository(tdb.db).recent(memo, 1))[0].createdAt).toBe(at(300).toISOString());
  });
  it("interrupted: says so, never the happy end", async () => {
    await give(memo, act("sleep", "home", 300, 20));
    await give(memo, go(25));
    expect(await told(memo)).toEqual(["Memo started to sleep at the house, but left early."]);
  });
  it("a plain story names the place once", () => {
    expect(plainStory("Memo", "home", "sleep at home")).toBe("Memo went to the house to sleep.");
    expect(plainStory("Memo", "garden", "work in the garden", "Sena")).toBe("Memo went to the garden to work with Sena.");
    expect(plainStory("Memo", "funfair", "ride the rollercoaster")).toBe("Memo went to the rollercoaster to ride the rollercoaster.");
  });
  it("called away before getting there: nothing happened, nothing is told", async () => {
    await give(memo, act("cook", "kitchen", 300, null));
    await give(memo, go(3));
    expect(await told(memo)).toEqual([]);
  });
  it("time ran out and it never got in (a full place): nothing is told", async () => {
    await give(memo, act("swim", "pool", 100, null));
    await give(memo, go(200));
    expect(await told(memo)).toEqual([]);
  });
  it("long enough there counts as done, even just before the end", async () => {
    const swim = act("swim", "pool", 300, 20);
    await give(memo, swim);
    await give(memo, go(20 + swim.action!.seconds + 1));
    expect(await told(memo)).toEqual(["THE STORY"]);
  });
  it("a hug happens on arrival, and the other one remembers it too", async () => {
    await give(memo, act("hug", "plaza", 60, 10, { targetName: "Sena", story: { text: "Memo and Sena shared a hug.", also: sena } }));
    await give(memo, go(12));
    expect(await told(memo)).toEqual(["Memo and Sena shared a hug."]);
    expect(await told(sena)).toEqual(["Memo and Sena shared a hug."]);
  });
  it("no hug when it never got there", async () => {
    await give(memo, act("hug", "plaza", 60, null, { targetName: "Sena", story: { text: "Memo and Sena shared a hug.", also: sena } }));
    await give(memo, go(5));
    expect([...(await told(memo)), ...(await told(sena))]).toEqual([]);
  });

  describe("together", () => {
    const both = async (senaArrived: number | null) => {
      await give(memo, act("swim", "pool", 100, 20, { targetName: "Sena", story: { text: "Memo and Sena raced each other in the pool." } }));
      await give(sena, act("swim", "pool", 100, senaArrived, { targetName: "Memo", story: { text: "Sena joined Memo to swim." } }));
    };
    it("the other one was called away halfway: the one who stayed says so", async () => {
      await both(20);
      await give(sena, go(30));
      await give(memo, go(150));
      expect(await told(sena)).toEqual(["Sena started to swim with Memo at the pool, but left early."]);
      expect(await told(memo)).toEqual(["Memo went to the pool to swim with Sena, who left early."]);
    });
    it("the other one never came", async () => {
      await both(null);
      await give(sena, go(5));
      await give(memo, go(150));
      expect(await told(sena)).toEqual([]);
      expect(await told(memo)).toEqual(["Memo went to the pool to swim with Sena, who never came."]);
    });
    it("both stayed: both stories", async () => {
      await both(20);
      await give(sena, go(150));
      await give(memo, go(150));
      expect([await told(sena), await told(memo)]).toEqual([["Sena joined Memo to swim."], ["Memo and Sena raced each other in the pool."]]);
    });
  });
});
