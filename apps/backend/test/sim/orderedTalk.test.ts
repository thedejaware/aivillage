import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DEFAULT_ZONES, ZONE_DISPLAY, colorForId, type OwnerOrder } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { CannedLlmClient } from "../../src/sim/cannedLlm.js";
import { talkOnArrival } from "../../src/sim/orderedTalk.js";
import { DrizzleRelationshipRepository } from "../../src/db/relationshipRepository.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleConversationRepository } from "../../src/db/conversationRepository.js";

let tdb: TestDb;
let memoId: string;
let raviId: string;

beforeAll(async () => {
  tdb = await startTestDb();
  // @ts-expect-error drizzle exposes raw client via session.client
  const client = tdb.db.session.client as { unsafe: (q: string) => Promise<{ id: string }[]> };
  const [m] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Memo', false, 'event_space') returning id`);
  const [r] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Ravi', true, 'event_space') returning id`);
  memoId = m.id;
  raviId = r.id;
});

afterAll(async () => {
  await tdb.stop();
});

const convo = JSON.stringify({
  lines: [
    { speaker: "Memo", text: "My owner sent me to say hi!" },
    { speaker: "Ravi", text: "Well, hi back." },
    { speaker: "Memo", text: "Coffee later?" }
  ],
  deltaAtoB: 4,
  deltaBtoA: 3,
  moment: null
});

describe("talkOnArrival", () => {
  it("plays the conversation line by line, next to the target", async () => {
    const { frames } = await talkOnArrival(memoId, raviId, new CannedLlmClient([convo]), tdb.db);
    expect(frames.length).toBe(3);
    const says = frames.map((f) => {
      const speaker = f.twins.find((t) => t.say && t.say.includes(["My owner", "Well, hi", "Coffee"][frames.indexOf(f)]));
      return speaker?.name;
    });
    expect(says).toEqual(["Memo", "Ravi", "Memo"]);
    // both stand at THE LAWN (event_space)
    const lawn = DEFAULT_ZONES.find((z) => z.name === "event_space")!;
    for (const t of frames[0].twins) {
      expect(Math.abs(t.col - lawn.col)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(t.row - lawn.row)).toBeLessThanOrEqual(1.5);
    }
  });

  it("shifts feelings both ways and leaves a memory for both twins", async () => {
    const rel = new DrizzleRelationshipRepository(tdb.db);
    expect((await rel.get(memoId, raviId))?.score).toBe(4);
    expect((await rel.get(raviId, memoId))?.score).toBe(3);
    const mem = new DrizzleMemoryRepository(tdb.db);
    expect((await mem.recent(memoId, 5)).some((m) => m.kind === "chat")).toBe(true);
    expect((await mem.recent(raviId, 5)).some((m) => m.kind === "chat")).toBe(true);
  });

  it("saves the whole talk for the Talks tab (kind talk, at the target's zone)", async () => {
    const saved = await new DrizzleConversationRepository(tdb.db).recent(10);
    expect(saved.length).toBe(1);
    expect(saved[0]).toMatchObject({
      kind: "talk",
      zone: "event_space",
      twins: [
        { id: memoId, name: "Memo", colorHex: colorForId(memoId) },
        { id: raviId, name: "Ravi", colorHex: colorForId(raviId) }
      ],
      lines: [
        { speaker: "Memo", text: "My owner sent me to say hi!" },
        { speaker: "Ravi", text: "Well, hi back." },
        { speaker: "Memo", text: "Coffee later?" }
      ],
      moment: null
    });
  });

  it("returns no frames when the brain fails, instead of throwing", async () => {
    const { frames } = await talkOnArrival(memoId, raviId, new CannedLlmClient(["not json"]), tdb.db);
    expect(frames).toEqual([]);
  });
});

describe("talkOnArrival: 'tell Ravi …'", () => {
  it("passes the owner's message into the conversation", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const memo = (await repo.getById(memoId))!;
    const now = Date.now();
    await repo.save({
      ...memo,
      order: {
        kind: "talk_to", zone: "event_space", targetName: "Ravi", label: "Going to tell Ravi something",
        issuedAt: new Date(now).toISOString(), holdUntil: new Date(now + 60_000).toISOString(), message: "dinner is ready"
      }
    });
    const prompts: string[] = [];
    await talkOnArrival(memoId, raviId, { generate: async (p: string) => { prompts.push(p); return convo; } }, tdb.db);
    expect(prompts[0]).toContain("dinner is ready");
  });
});

describe("talkOnArrival: the place, and whose idea it was", () => {
  it("the AI is told the place the talk is saved at", async () => {
    const prompts: string[] = [];
    await talkOnArrival(memoId, raviId, { generate: async (p: string) => { prompts.push(p); return convo; } }, tdb.db);
    const [saved] = await new DrizzleConversationRepository(tdb.db).recent(1);
    expect(prompts[0]).toContain(`are both at ${ZONE_DISPLAY[saved.zone!]} right now`);
  });

  it("a talk the twin started by itself is not saved as the player's order", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const order: OwnerOrder = {
      kind: "talk_to", auto: true, zone: "event_space", targetName: "Ravi", label: "Going to talk to Ravi",
      issuedAt: new Date().toISOString(), holdUntil: new Date(Date.now() + 60_000).toISOString()
    };
    await repo.save({ ...(await repo.getById(memoId))!, order });
    await talkOnArrival(memoId, raviId, new CannedLlmClient([convo]), tdb.db);
    expect((await new DrizzleConversationRepository(tdb.db).recent(1))[0].kind).toBe("chat");
    await repo.save({ ...(await repo.getById(memoId))!, order: { ...order, auto: undefined } });
    await talkOnArrival(memoId, raviId, new CannedLlmClient([convo]), tdb.db);
    expect((await new DrizzleConversationRepository(tdb.db).recent(1))[0].kind).toBe("talk");
  });
});

describe("talkOnArrival: the talk is over", () => {
  const walk = (extra: Partial<OwnerOrder> = {}): OwnerOrder => ({
    kind: "talk_to", zone: "event_space", targetName: "Ravi", label: "Going to talk to Ravi",
    issuedAt: new Date().toISOString(), holdUntil: new Date(Date.now() + 600_000).toISOString(), ...extra
  });
  const give = async (order: OwnerOrder) => {
    const repo = new DrizzleTwinRepository(tdb.db);
    await repo.save({ ...(await repo.getById(memoId))!, order });
  };
  const orderNow = async () => (await new DrizzleTwinRepository(tdb.db).getById(memoId))!.order;

  it("the order lasts only while the lines are read", async () => {
    await give(walk());
    await talkOnArrival(memoId, raviId, new CannedLlmClient([convo]), tdb.db);
    const left = Date.parse((await orderNow())!.holdUntil) - Date.now();
    expect(left).toBeGreaterThan(3_000);
    expect(left).toBeLessThan(60_000);
  });
  it("a failed talk ends it at once", async () => {
    await give(walk());
    await talkOnArrival(memoId, raviId, new CannedLlmClient(["not json"]), tdb.db);
    expect(await orderNow()).toBeNull();
  });
  it("a new order given while the AI was writing is kept", async () => {
    await give(walk());
    const newer = walk({ kind: "go", zone: "gym", targetName: null, label: "Heading to THE GYM", issuedAt: new Date(Date.now() + 5).toISOString() });
    await talkOnArrival(memoId, raviId, { generate: async () => { await give(newer); return convo; } }, tdb.db);
    expect(await orderNow()).toEqual(newer);
  });
  it("an order waiting behind the talk survives it", async () => {
    await give(walk({ next: [{ type: "go", zone: "garden" }] }));
    await talkOnArrival(memoId, raviId, new CannedLlmClient(["not json"]), tdb.db);
    const o = (await orderNow())!;
    expect(o.next).toEqual([{ type: "go", zone: "garden" }]);
    expect(Date.parse(o.holdUntil)).toBeLessThanOrEqual(Date.now());
  });
  it("both remember how it ended, not only the first line", async () => {
    const mem = new DrizzleMemoryRepository(tdb.db);
    const no = { lines: [{ speaker: "Memo", text: "Coffee?" }, { speaker: "Ravi", text: "Maybe next time." }], deltaAtoB: 0, deltaBtoA: 0, moment: null };
    await talkOnArrival(memoId, raviId, new CannedLlmClient([JSON.stringify(no)]), tdb.db);
    expect((await mem.recent(memoId, 1))[0].content).toContain("Maybe next time.");
    await talkOnArrival(memoId, raviId, new CannedLlmClient([JSON.stringify({ ...no, summary: "Memo asked Ravi for coffee; Ravi said no." })]), tdb.db);
    expect((await mem.recent(raviId, 1))[0].content).toBe("Memo asked Ravi for coffee; Ravi said no.");
  });
});
