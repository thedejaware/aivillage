import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { LlmClient, OwnerOrder, Twin, WorldState } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { runPlainTalk } from "../../src/sim/orderedTalk.js";
import { runDay } from "../../src/sim/runDay.js";
import { leaveTogether } from "../../src/sim/together.js";
import { CannedLlmClient } from "../../src/sim/cannedLlm.js";
import { clearQueuedSteps, queuedSteps } from "../../src/sim/stepQueue.js";
import { isClaimed } from "../../src/sim/twinLocks.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";

/** Two twins agree on something in a plain talk ("Yes, let's go"): they really go and do it. */

let tdb: TestDb;
let memoId: string;
let senaId: string;
type Client = { unsafe: (q: string) => Promise<{ id: string }[]> };
let client: Client;

beforeAll(async () => {
  tdb = await startTestDb();
  // @ts-expect-error drizzle exposes raw client via session.client
  client = tdb.db.session.client as Client;
  [{ id: memoId }] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Memo', false, 'library') returning id`);
  [{ id: senaId }] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Sena', true, 'library') returning id`);
});
afterAll(async () => { await tdb.stop(); });
beforeEach(async () => {
  await client.unsafe(`delete from conversations; delete from memories; delete from relationships; update twins set owner_order = null, stamina = 100, energy = 10, energy_updated_at = now(), location_zone = 'library'`);
  clearQueuedSteps();
});

const repo = () => new DrizzleTwinRepository(tdb.db);
const get = async (id: string): Promise<Twin> => (await repo().getById(id))!;
const orders = async () => [(await get(memoId)).order, (await get(senaId)).order];
const order = (o: Partial<OwnerOrder>): OwnerOrder => ({
  kind: "talk_to", zone: "library", targetName: "Sena", label: "Going to tell Sena something", message: "shall we have a sandwich?",
  issuedAt: new Date().toISOString(), holdUntil: new Date(Date.now() + 600_000).toISOString(), ...o
});
const give = async (id: string, o: OwnerOrder) => repo().save({ ...(await get(id)), order: o });
const reading = () => order({
  kind: "act", auto: true, targetName: null, label: "read", message: undefined, arrivedAt: new Date().toISOString(),
  action: { id: "read_library", label: "read", emoji: "📚", anim: "read", place: "library", seconds: 90, targetName: null } as unknown as OwnerOrder["action"]
});

/** A talk that ends with a clear yes. */
const lunch = (over: Record<string, unknown> = {}) => JSON.stringify({
  lines: [
    { speaker: "Memo", text: "Sena, shall we have a sandwich at the café?" },
    { speaker: "Sena", text: "Yes, let's go now, the book can wait." }
  ],
  deltaAtoB: 2, deltaBtoA: 2, moment: null, summary: "Memo and Sena agreed to have a sandwich.",
  agreed: true, plan: [{ zone: "maker_space", action: "eat" }], ...over
});

async function talk(answer: string, over: { onWait?: () => Promise<void>; llm?: LlmClient } = {}) {
  const frames: WorldState[] = [];
  const waits: number[] = [];
  await runPlainTalk(memoId, senaId, {
    db: tdb.db, llm: over.llm ?? new CannedLlmClient([answer]),
    emitFrames: (f) => { frames.push(...f); }, emitWorld: async () => undefined,
    wait: async (ms) => { waits.push(ms); await over.onWait?.(); }
  });
  return { frames, waits };
}

describe("a yes in a plain talk", () => {
  it("both go to the café together, although Sena was reading", async () => {
    await give(memoId, order({}));
    await give(senaId, reading());
    const { frames } = await talk(lunch());
    expect(frames.length).toBe(2);
    const [memo, sena] = await orders();
    expect(memo).toMatchObject({ kind: "act", auto: true, zone: "maker_space", targetName: "Sena", action: { id: "eat" } });
    expect(sena).toMatchObject({ kind: "act", auto: true, zone: "maker_space", targetName: "Memo", action: { id: "eat" } });
    expect((await get(senaId)).locationZone).toBe("maker_space");
  });

  it("they leave after the last line is read, and no loop takes them away meanwhile", async () => {
    await give(memoId, order({}));
    let during: { zones: (string | undefined)[]; held: boolean[] } | null = null;
    const { waits } = await talk(lunch(), {
      onWait: async () => { during = { zones: (await orders()).map((o) => o?.zone), held: [isClaimed(memoId), isClaimed(senaId)] }; }
    });
    expect(waits.length).toBe(1);
    expect(waits[0]).toBeGreaterThan(6_000);
    expect(during).toEqual({ zones: ["library", undefined], held: [true, true] });
    expect([isClaimed(memoId), isClaimed(senaId)]).toEqual([false, false]);
  });

  it("Recent Life can tell it: both carry the story", async () => {
    await give(memoId, order({}));
    await talk(lunch());
    expect((await orders()).map((o) => o?.story?.text)).toEqual([
      "Memo went to the café to eat something with Sena.", "Sena went to the café to eat something with Memo."
    ]);
  });

  it.each([
    ["no clear yes", { agreed: false }],
    ["the AI forgot to say", { agreed: undefined }],
    ["agreed on nothing they can do", { plan: null }],
    ["a place that isn't in the village", { plan: [{ zone: "hill path", action: "eat" }] }]
  ])("%s → nothing starts", async (_name, over) => {
    await give(memoId, order({}));
    await give(senaId, reading());
    await talk(lunch(over));
    const [memo, sena] = await orders();
    expect(memo?.kind).toBe("talk_to");
    expect(sena).toMatchObject({ zone: "library", label: "read" });
    expect([...queuedSteps(memoId), ...queuedSteps(senaId)]).toEqual([]);
  });

  it("a newer order of the player wins: nobody goes", async () => {
    await give(memoId, order({}));
    const newer = [
      order({ kind: "go", zone: "gym", targetName: null, label: "Heading to THE GYM" }),
      order({ label: "Going to talk to Sena", message: null }),
      order({ kind: "act", auto: true, zone: "cinema", targetName: "Ravi", label: "watch a movie with Ravi", message: undefined }) // a yes on the invitation card
    ];
    for (const o of newer) {
      // given while the lines are read, and while the AI is still writing
      for (const when of ["reading", "writing"]) {
        await give(memoId, order({}));
        await give(senaId, reading());
        let n = o;
        const decide = async () => { await new Promise((r) => setTimeout(r, 5)); n = { ...o, issuedAt: new Date().toISOString() }; await give(memoId, n); };
        await talk(lunch(), when === "reading" ? { onWait: decide } : { llm: { generate: async () => { await decide(); return lunch(); } } });
        const [memo, sena] = await orders();
        expect(memo).toEqual(n);
        expect(sena?.zone).toBe("library");
        expect(queuedSteps(senaId)).toEqual([]);
      }
    }
  });

  it("a started meal finishes first: Sena comes after it, and the story doesn't claim she is there", async () => {
    await give(memoId, order({}));
    const cooking = { ...reading(), zone: "kitchen", label: "cook pasta", action: { ...reading().action!, id: "cook", place: "kitchen" } } as OwnerOrder;
    await give(senaId, cooking);
    await talk(lunch());
    const [memo, sena] = await orders();
    expect(memo?.zone).toBe("maker_space");
    expect(memo?.story?.text).toBe("Memo went to the café to eat something.");
    expect(sena?.zone).toBe("kitchen");
    expect(queuedSteps(senaId)).toMatchObject([{ zone: "maker_space", action: "eat", partner: "Memo" }]);
  });

  it("a tired twin sleeps first when the plan is tiring", async () => {
    await give(memoId, order({}));
    await client.unsafe(`update twins set stamina = 5 where name = 'Sena'`);
    await talk(lunch({ plan: [{ zone: "gym", action: "work_out" }] }));
    expect((await orders())[0]?.zone).toBe("gym");
    expect(queuedSteps(senaId).map((s) => s.action)).toEqual(["sleep", "work_out"]);
  });

  it("what the player asked for after the talk still waits", async () => {
    await give(memoId, order({ next: [{ type: "go", zone: "garden" }] }));
    await talk(lunch());
    expect((await orders())[0]).toMatchObject({ zone: "maker_space", next: [{ type: "go", zone: "garden" }] });
  });

  it("the AI may only plan places with room, and is asked for it in the same single call", async () => {
    await give(memoId, order({}));
    const prompts: string[] = [];
    await talk("", { llm: { generate: async (p) => { prompts.push(p); return lunch(); } } });
    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("- maker_space (THE CAFÉ)");
    expect(prompts[0]).toContain(`"agreed":bool`);
  });

  it("a broken answer frees both twins", async () => {
    await give(memoId, order({}));
    const { frames } = await talk("not json");
    expect(frames).toEqual([]);
    expect((await orders())[0]).toBeNull();
    expect([isClaimed(memoId), isClaimed(senaId)]).toEqual([false, false]);
  });
});

describe("a yes in a talk of a drama beat (runDay)", () => {
  const chat = JSON.stringify({ verb: "chat", target: "Sena", kind: null, narrative: "Memo waves." });
  const beat = async (llm: LlmClient) => runDay(llm, { onlyTwinId: memoId, beats: 1, db: tdb.db });

  it("both go once it was read", async () => {
    const { agreed } = await beat(new CannedLlmClient([chat, lunch()]));
    expect(agreed.length).toBe(1);
    await leaveTogether(agreed[0], { db: tdb.db, emitWorld: async () => undefined, wait: async () => undefined });
    expect((await orders()).map((o) => o?.zone)).toEqual(["maker_space", "maker_space"]);
  });

  it("a twin that follows the player's order is not asked away, and a yes doesn't count", async () => {
    await give(memoId, order({ kind: "stay", targetName: null, label: "Staying at THE LIBRARY", message: undefined }));
    const prompts: string[] = [];
    const answers = [chat, lunch()];
    const { agreed } = await beat({ generate: async (p) => { prompts.push(p); return answers.shift()!; } });
    expect(agreed).toEqual([]);
    expect(prompts[1]).toContain("can't go off together right now");
    expect((await orders())[0]?.kind).toBe("stay");
    expect((await new DrizzleMemoryRepository(tdb.db).recent(memoId, 5)).length).toBeGreaterThan(0);
  });
});
