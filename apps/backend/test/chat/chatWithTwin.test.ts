/**
 * Integration: owner chat → the twin ACTUALLY does what it was told.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { ZONE_DISPLAY, type LlmClient, type ToolTurn } from "@aivillage/shared";
import { clearQueuedSteps, setQueuedSteps } from "../../src/sim/stepQueue.js";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { chatWithTwin, releaseTwin } from "../../src/chat/twinChat.js";
import { CannedLlmClient } from "../../src/sim/cannedLlm.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";

let tdb: TestDb;
let userId: string;
let mineId: string;
let raviId: string;

/** A Claude-like brain that answers every turn with the given tool turn. */
const toolBrain = (turn: ToolTurn): LlmClient => ({
  generate: async () => "",
  generateWithTools: async () => turn
});

beforeAll(async () => {
  tdb = await startTestDb();
  // @ts-expect-error drizzle exposes raw client via session.client
  const client = tdb.db.session.client as { unsafe: (q: string) => Promise<{ id: string }[]> };
  const [u] = await client.unsafe(`insert into users (email) values ('owner@x.com') returning id`);
  userId = u.id;
  const [mine] = await client.unsafe(
    `insert into twins (name, owner_user_id, is_npc, energy, location_zone) values ('Memo', '${userId}', false, 5, 'plaza') returning id`
  );
  const [ravi] = await client.unsafe(
    `insert into twins (name, is_npc, energy, location_zone) values ('Ravi', true, 5, 'event_space') returning id`
  );
  mineId = mine.id;
  raviId = ravi.id;
});

afterAll(async () => {
  await tdb.stop();
});

const mine = async () => (await new DrizzleTwinRepository(tdb.db).getById(mineId))!;

describe("chatWithTwin: the twin's real plan", () => {
  it("its queued steps and waiting orders are in the prompt", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const before = await mine();
    const prompts: string[] = [];
    const brain: LlmClient = { generate: async () => "", generateWithTools: async (p) => { prompts.push(p); return { text: "", toolCalls: [{ name: "just_talk", input: { say: "Hi!" } }] }; } };
    setQueuedSteps(mineId, [{ zone: "pool", action: "swim", partner: "Ravi", narrative: "x" }]);
    await chatWithTwin(userId, "what will you do next?", brain, tdb.db);
    expect(prompts[0]).toContain("What you will do next: swim at THE POOL with Ravi.");
    clearQueuedSteps(mineId);
    await repo.save({
      ...before,
      order: {
        kind: "go", zone: "library", targetName: null, label: "Heading to THE LIBRARY", issuedAt: new Date().toISOString(),
        holdUntil: new Date(Date.now() + 60_000).toISOString(), next: [{ type: "go", zone: "gym" }, { type: "talk_to", targetName: "Ravi" }]
      }
    });
    await chatWithTwin(userId, "what will you do next?", brain, tdb.db);
    expect(prompts[1]).toContain(`What you will do next: go to ${ZONE_DISPLAY.gym}, then talk to Ravi.`);
    await repo.save({ ...(await mine()), order: null });
  });
});

describe("chatWithTwin commands", () => {
  it("executes a tool call: go_to moves the twin and holds the order", async () => {
    const out = await chatWithTwin(userId, "head to the lawn", toolBrain({
      text: "Off to the lawn!",
      toolCalls: [{ name: "go_to", input: { place: "event_space" } }]
    }), tdb.db);
    expect(out.reply).toBe("Off to the lawn!");
    expect(out.command).toEqual({ type: "go", zone: "event_space" });
    expect(out.worldChanged).toBe(true);
    const t = await mine();
    expect(t.locationZone).toBe("event_space");
    expect(t.order?.kind).toBe("go");
  });

  it("still obeys when the model forgets to call the tool", async () => {
    const out = await chatWithTwin(userId, "go to the cafe", toolBrain({ text: "Sure thing!", toolCalls: [] }), tdb.db);
    expect(out.reply).toBe("Sure thing!");
    expect(out.command).toEqual({ type: "go", zone: "maker_space" });
    expect((await mine()).locationZone).toBe("maker_space");
  });

  it("talk_to walks to the villager and reports who it is", async () => {
    const out = await chatWithTwin(userId, "go say hi", toolBrain({
      text: "",
      toolCalls: [{ name: "talk_to", input: { name: "Ravi" } }]
    }), tdb.db);
    expect(out.targetTwinId).toBe(raviId);
    expect(out.reply).toContain("Ravi"); // no spoken text → short acknowledgement
    const t = await mine();
    expect(t.locationZone).toBe("event_space");
    expect(t.order).toMatchObject({ kind: "talk_to", targetName: "Ravi" });
  });

  it("works on the offline canned brain too", async () => {
    const canned = new CannedLlmClient([JSON.stringify({ verb: "work", target: null, narrative: "x" })]);
    const out = await chatWithTwin(userId, "walk to the stage", canned, tdb.db);
    expect(out.reply).toBe("On my way to THE STAGE!");
    expect((await mine()).locationZone).toBe("plaza");
  });

  it("'do whatever you want' releases the twin", async () => {
    const out = await chatWithTwin(userId, "ok, do whatever you want", toolBrain({ text: "Yay!", toolCalls: [] }), tdb.db);
    expect(out.command).toEqual({ type: "free" });
    expect(out.order).toBeNull();
    expect((await mine()).order).toBeNull();
  });

  it("plain conversation changes nothing in the world", async () => {
    const before = await mine();
    const out = await chatWithTwin(userId, "how was your day?", toolBrain({ text: "Lovely!", toolCalls: [] }), tdb.db);
    expect(out.command).toBeNull();
    expect(out.worldChanged).toBe(false);
    expect((await mine()).locationZone).toBe(before.locationZone);
  });
});

describe("chatWithTwin: questions and narration", () => {
  const stretch = { name: "do_action", input: { action: "stretch" } };

  it("a question never starts an action, even when the model calls one", async () => {
    const before = await mine();
    const out = await chatWithTwin(userId, "what are you doing now?", toolBrain({ text: "Just enjoying the sun!", toolCalls: [stretch] }), tdb.db);
    expect(out).toMatchObject({ reply: "Just enjoying the sun!", command: null, worldChanged: false });
    expect((await mine()).order).toEqual(before.order);
    const gym = await chatWithTwin(userId, "did you go to the gym?", toolBrain({ text: "Not yet!", toolCalls: [] }), tdb.db);
    expect(gym).toMatchObject({ command: null, worldChanged: false });
  });

  it("on a question the model gets no action tools, so it can't promise one", async () => {
    const offered: string[][] = [];
    const llm: LlmClient = {
      generate: async () => "",
      generateWithTools: async (_p, tools) => { offered.push(tools.map((t) => t.name)); return { text: "Hi!", toolCalls: [] }; }
    };
    await chatWithTwin(userId, "where is Ravi?", llm, tdb.db);
    await chatWithTwin(userId, "can you dance?", llm, tdb.db);
    expect(offered[0]).toEqual(["just_talk", "remember_fact"]);
    expect(offered[1]).toContain("do_action");
  });

  it("asking for something with a question still works", async () => {
    const out = await chatWithTwin(userId, "can you stretch?", toolBrain({ text: "Sure!", toolCalls: [stretch] }), tdb.db);
    expect(out.command).toMatchObject({ type: "act", action: "stretch" });
    expect(out.worldChanged).toBe(true);
  });

  it("the twin never says \"the real Memo wants me to…\"", async () => {
    const out = await chatWithTwin(userId, "convince Ravi to drink coffee with me", toolBrain({
      text: "The real Memo wants me to convince Ravi to drink coffee with them. I'll go persuade Ravi.",
      toolCalls: [{ name: "persuade", input: { name: "Ravi", goal: "drink coffee with me" } }]
    }), tdb.db);
    expect(out.command?.type).toBe("persuade");
    expect(out.reply).toBe("Going to find Ravi — I'll try to convince them!");
  });
});

describe("chatWithTwin: just talk, two orders, memory", () => {
  const talk = toolBrain({ text: "", toolCalls: [{ name: "just_talk", input: { say: "Let me think…" } }] });

  it("when the AI only talks, the word rules start nothing", async () => {
    for (const m of ["Hey, did Ravi agree to go to the garden?", "My mom always told me to stay here and wait for the rain to stop"]) {
      expect(await chatWithTwin(userId, m, talk, tdb.db)).toMatchObject({ command: null, worldChanged: false });
    }
  });
  it("…but a short clear order is still obeyed", async () => {
    expect((await chatWithTwin(userId, "ok stop", talk, tdb.db)).command).toEqual({ type: "stay" });
    expect((await chatWithTwin(userId, "ok, do whatever you want", talk, tdb.db)).command).toEqual({ type: "free" });
  });
  it("the second order waits on the first", async () => {
    const out = await chatWithTwin(userId, "go to the library, then the garden", toolBrain({ text: "", toolCalls: [
      { name: "go_to", input: { say: "Sure!", place: "library" } }, { name: "go_to", input: { say: "Sure!", place: "garden" } }
    ] }), tdb.db);
    expect(out.order).toMatchObject({ kind: "go", zone: "library", next: [{ type: "go", zone: "garden" }] });
    expect((await mine()).order?.next).toEqual([{ type: "go", zone: "garden" }]);
  });
  it("the AI says \"first…, then…\" but orders only the first: my own words bring the second", async () => {
    const first = toolBrain({ text: "", toolCalls: [{ name: "go_to", input: { say: "First the library!", place: "library" } }] });
    const next = async (m: string) => (await chatWithTwin(userId, m, first, tdb.db)).order?.next;
    expect(await next("go to the library and then go to the garden")).toEqual([{ type: "go", zone: "garden" }]);
    expect(await next("go to the library, then swim, then go to the cafe")).toMatchObject([{ type: "act", action: "swim" }, { type: "go", zone: "maker_space" }]);
    expect(await next("go to the library")).toBeUndefined();
    expect(await next("go to the library then tell me what you see")).toBeUndefined();
  });
  it("an old talk is not pushed out of the prompt by small orders", async () => {
    const { DrizzleMemoryRepository } = await import("../../src/db/memoryRepository.js");
    const mem = new DrizzleMemoryRepository(tdb.db);
    const at = Date.now();
    const add = (kind: string, content: string, ms: number) =>
      mem.append({ id: crypto.randomUUID(), twinId: mineId, kind, content, importance: 1, createdAt: new Date(at + ms).toISOString() });
    await add("chat", "Memo asked Ravi for coffee; Ravi said maybe next time.", 1000);
    for (let i = 0; i < 14; i++) await add("order", `Memo: heading somewhere ${i}.`, 2000 + i);
    const prompts: string[] = [];
    await chatWithTwin(userId, "did Ravi say yes?", { generate: async () => "", generateWithTools: async (p) => { prompts.push(p); return { text: "Hm", toolCalls: [] }; } }, tdb.db);
    expect(prompts[0]).toContain("Ravi said maybe next time");
  });
});

describe("releaseTwin", () => {
  it("clears the owner order without a chat turn", async () => {
    await chatWithTwin(userId, "stay here", toolBrain({ text: "ok", toolCalls: [] }), tdb.db);
    expect((await mine()).order?.kind).toBe("stay");
    expect(await releaseTwin(userId, tdb.db)).toBe(true);
    expect((await mine()).order).toBeNull();
    expect(await releaseTwin(userId, tdb.db)).toBe(false); // nothing to release
  });
});

describe("chatWithTwin actions", () => {
  // @ts-expect-error drizzle exposes raw client via session.client
  const sql = () => tdb.db.session.client as { unsafe: (q: string) => Promise<Record<string, unknown>[]> };

  it("a hug Ravi agrees to brings them closer and both remember it", async () => {
    await sql().unsafe(`delete from relationships; insert into relationships (from_twin_id, to_twin_id, score) values ('${raviId}', '${mineId}', 40)`);
    const out = await chatWithTwin(userId, "hug Ravi", toolBrain({ text: "", toolCalls: [] }), tdb.db);
    expect(out.order).toMatchObject({ kind: "act", targetName: "Ravi", action: { id: "hug", refused: false } });
    const rel = await sql().unsafe(`select score from relationships where from_twin_id = '${mineId}' and to_twin_id = '${raviId}'`);
    expect(Number(rel[0].score)).toBeGreaterThan(0);
    // …once my twin really got there
    const hugs = () => sql().unsafe(`select twin_id from memories where kind = 'act' and content like '%hug%'`);
    expect(await hugs()).toEqual([]);
    const repo = new DrizzleTwinRepository(tdb.db);
    const t = await mine();
    await repo.save({ ...t, order: { ...t.order!, arrivedAt: new Date().toISOString() } });
    await repo.save({ ...t, order: null });
    expect((await hugs()).map((m) => m.twin_id).sort()).toEqual([mineId, raviId].sort());
  });

  it("a cheek kiss Ravi refuses hurts a little and is remembered", async () => {
    await sql().unsafe(`delete from relationships; insert into relationships (from_twin_id, to_twin_id, score) values ('${raviId}', '${mineId}', -40)`);
    const out = await chatWithTwin(userId, "kiss Ravi on the cheek", toolBrain({ text: "", toolCalls: [] }), tdb.db);
    expect(out.order!.action).toMatchObject({ id: "kiss_cheek", refused: true });
    const rel = await sql().unsafe(`select score from relationships where from_twin_id = '${mineId}' and to_twin_id = '${raviId}'`);
    expect(Number(rel[0].score)).toBeLessThan(0);
  });

  it("remembers an order as the twin's own doing, never as the owner's", async () => {
    await chatWithTwin(userId, "head to the lawn", toolBrain({
      text: "Off!", toolCalls: [{ name: "go_to", input: { place: "event_space" } }]
    }), tdb.db);
    const mem = await sql().unsafe(`select content from memories where twin_id = '${mineId}' and kind = 'order' order by created_at desc limit 1`);
    expect(String(mem[0]?.content)).toMatch(/^Memo: .+\.$/);
    expect(String(mem[0]?.content)).not.toMatch(/owner/i);
  });

  it("something against the rules is refused in character and changes nothing", async () => {
    const out = await chatWithTwin(userId, "punch Ravi", toolBrain({
      text: "Sure!", toolCalls: [{ name: "do_action", input: { action: "punch", target: "Ravi" } }]
    }), tdb.db);
    expect(out.worldChanged).toBe(false);
    expect(out.reply).toMatch(/violence/);
  });
});

describe("chatWithTwin: energy", () => {
  // @ts-expect-error drizzle exposes raw client via session.client
  const sql = () => tdb.db.session.client as { unsafe: (q: string) => Promise<Record<string, unknown>[]> };

  it("a tired twin answers exactly \"I'm tired, let me rest first.\" and goes to rest by itself", async () => {
    await sql().unsafe(`update twins set stamina = 12, owner_order = null where id = '${mineId}'`);
    const out = await chatWithTwin(userId, "go swimming", toolBrain({
      text: "Yes! Swimming now!", toolCalls: [{ name: "do_action", input: { action: "swim" } }]
    }), tdb.db);
    expect(out.reply).toBe("I'm tired, let me rest first.");
    expect(out.worldChanged).toBe(true);
    const t = await mine();
    expect(t.order).toMatchObject({ kind: "act", auto: true, zone: "home", action: { id: "sleep" }, energyTo: 100 });
    expect(t.stamina).toBe(12); // sleep starts once it gets there
  });

  it("an order sets the energy it will spend once the twin is there", async () => {
    await sql().unsafe(`update twins set stamina = 90, owner_order = null where id = '${mineId}'`);
    await chatWithTwin(userId, "ride the rollercoaster", toolBrain({ text: "Wheee!", toolCalls: [] }), tdb.db);
    expect(await mine()).toMatchObject({ stamina: 90, locationZone: "funfair", order: { kind: "act", zone: "funfair", energyTo: 82 } });
  });

  it("'take Ravi to the cinema': Ravi comes along when he likes the twin", async () => {
    await sql().unsafe(`update twins set stamina = 90, owner_order = null; delete from relationships;
      insert into relationships (from_twin_id, to_twin_id, score) values ('${raviId}', '${mineId}', 30)`);
    const out = await chatWithTwin(userId, "take Ravi to the cinema", toolBrain({ text: "", toolCalls: [] }), tdb.db);
    expect(out.order).toMatchObject({ zone: "cinema", targetName: "Ravi", action: { id: "watch_movie" } });
    const ravi = (await new DrizzleTwinRepository(tdb.db).getById(raviId))!;
    expect(ravi).toMatchObject({ locationZone: "cinema", stamina: 90, order: { auto: true, zone: "cinema", targetName: "Memo", action: { id: "watch_movie" }, energyTo: 87 } });
  });

  it("…and goes alone when Ravi says no", async () => {
    await sql().unsafe(`update twins set stamina = 90, owner_order = null; delete from relationships;
      insert into relationships (from_twin_id, to_twin_id, score) values ('${raviId}', '${mineId}', -60)`);
    const out = await chatWithTwin(userId, "take Ravi to the cinema", toolBrain({ text: "", toolCalls: [] }), tdb.db);
    expect(out.order).toMatchObject({ zone: "cinema", targetName: null });
    expect((await new DrizzleTwinRepository(tdb.db).getById(raviId))!.order).toBeNull();
    expect(out.reply).toMatch(/Ravi/);
  });
});

describe("chatWithTwin: the kitchen", () => {
  // @ts-expect-error drizzle exposes raw client via session.client
  const sql = () => tdb.db.session.client as { unsafe: (q: string) => Promise<Record<string, unknown>[]> };

  it("'cook pasta' (no AI): the twin goes to cook it and says so", async () => {
    await sql().unsafe(`update twins set stamina = 70, owner_order = null`);
    const out = await chatWithTwin(userId, "cook pasta", null, tdb.db);
    expect(out.reply).toContain("On it — cooking pasta!");
    const t = await mine();
    expect(t).toMatchObject({ locationZone: "kitchen", order: { zone: "kitchen", action: { id: "cook", dish: { name: "pasta", look: "pasta" } } } });
    expect(t.order!.energyPhases!.length).toBeGreaterThan(0);
  });

  it("the model called do_action cook without the dish: the owner's words still name it", async () => {
    await sql().unsafe(`update twins set stamina = 70, owner_order = null`);
    await chatWithTwin(userId, "cook me a steak please", toolBrain({ text: "Yum!", toolCalls: [{ name: "do_action", input: { action: "cook" } }] }), tdb.db);
    expect((await mine()).order!.action!.dish).toEqual({ name: "steak", look: "steak" });
  });

  it("'cook pasta with Ravi': Ravi comes along and cooks the same dish", async () => {
    await sql().unsafe(`update twins set stamina = 90, owner_order = null; delete from relationships;
      insert into relationships (from_twin_id, to_twin_id, score) values ('${raviId}', '${mineId}', 30)`);
    await chatWithTwin(userId, "cook pasta with Ravi", toolBrain({ text: "", toolCalls: [] }), tdb.db);
    const ravi = (await new DrizzleTwinRepository(tdb.db).getById(raviId))!;
    expect(ravi).toMatchObject({ locationZone: "kitchen", order: { auto: true, zone: "kitchen", targetName: "Memo", action: { id: "cook", dish: { name: "pasta" } } } });
    expect(ravi.order!.energyPhases!.length).toBeGreaterThan(0);
    expect(ravi.order!.energyTo ?? null).toBeNull();
  });

  it("a tired twin asked to cook goes home to sleep", async () => {
    await sql().unsafe(`update twins set stamina = 12, owner_order = null where id = '${mineId}'`);
    const out = await chatWithTwin(userId, "cook pasta", null, tdb.db);
    expect(out.reply).toBe("I'm tired, let me rest first.");
    expect((await mine()).order).toMatchObject({ zone: "home", action: { id: "sleep" } });
  });
});

describe("chatWithTwin without an AI set up", () => {
  it("still follows simple orders", async () => {
    const out = await chatWithTwin(userId, "go to the lawn", null, tdb.db);
    expect(out.command).toEqual({ type: "go", zone: "event_space" });
    expect(out.reply).toBe("On my way to THE LAWN!");
  });
  it("points the player to Settings for real conversation", async () => {
    const out = await chatWithTwin(userId, "how are you?", null, tdb.db);
    expect(out.reply).toMatch(/Settings/);
  });
});
