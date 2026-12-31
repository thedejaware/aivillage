import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { ZONE_DISPLAY } from "@aivillage/shared";
import type { LlmClient, TalkLinesEvent, TalkStateEvent, Twin, TwinCommand } from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import {
  buildPersuasionPrompt, parsePersuasionChunk, runPersuasion, type PersuasionDeps, type PersuasionRequest
} from "../../src/sim/persuasion.js";
import { TalkRegistry, type TalkControl } from "../../src/sim/talkRegistry.js";
import { placeOptions } from "../../src/agent/nextStepPlanner.js";
import { clearQueuedSteps, queuedSteps } from "../../src/sim/stepQueue.js";
import { isClaimed } from "../../src/sim/twinLocks.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleRelationshipRepository } from "../../src/db/relationshipRepository.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";
import { DrizzleConversationRepository } from "../../src/db/conversationRepository.js";

const BANNED = /your owner|owner asked|owner wants|owner must|owner is in charge/i;

const twin = (name: string, extra: Partial<Twin> = {}): Twin => ({
  id: `id-${name}`, ownerUserId: null, name, traits: ["curious"], goals: ["make friends"], avatarSpriteUrl: null,
  skills: { building: 0, coding: 0, art: 0, social: 0 }, reputation: 0, locationZone: "event_space",
  energy: 0, energyUpdatedAt: new Date(0).toISOString(), isNpc: true, ...extra
});

const chunk = (o: Record<string, unknown>) =>
  JSON.stringify({
    lines: [], done: false, outcome: null, condition: null, goal: null, plan: null, feeling: null,
    deltaAtoB: 0, deltaBtoA: 0, summary: null, ...o
  });

describe("parsePersuasionChunk", () => {
  const places = placeOptions([], "x", new Date());
  const names = ["Memo", "Sena"];

  it("drops lines by unknown speakers and keeps the rest", () => {
    const c = parsePersuasionChunk(
      chunk({ lines: [{ speaker: "Memo", text: "Cinema?" }, { speaker: "Bob", text: "Hi" }, { speaker: "sena", text: "Which movie?" }] }),
      names, places
    );
    expect(c.lines).toEqual([{ speaker: "Memo", text: "Cinema?" }, { speaker: "Sena", text: "Which movie?" }]);
    expect(c.done).toBe(false);
    expect(c.outcome).toBeNull();
  });

  it("drops plan steps it can't do (max 3) and clamps deltas", () => {
    const c = parsePersuasionChunk(
      chunk({
        lines: [{ speaker: "Sena", text: "Fine!" }],
        outcome: "yes",
        plan: [
          { zone: "moon", action: "fly to the moon" },
          { zone: "cinema", action: "watch_movie" },
          { zone: "kitchen", action: "cook", dish: "pasta" },
          { zone: "maker_space", action: "drink_coffee" },
          { zone: "event_space", action: "sit" }
        ],
        deltaAtoB: 99,
        deltaBtoA: -99
      }),
      names, places
    );
    expect(c.plan!.map((s) => [s.zone, s.action])).toEqual([["cinema", "watch_movie"], ["kitchen", "cook"], ["maker_space", "drink_coffee"]]);
    expect(c.plan![1].dish?.name).toBe("pasta");
    expect(c.deltaAtoB).toBe(20);
    expect(c.deltaBtoA).toBe(-20);
  });

  it("an outcome means the talk is done", () => {
    const c = parsePersuasionChunk(chunk({ lines: [{ speaker: "Sena", text: "Yes!" }], outcome: "yes", done: false }), names, places);
    expect(c.done).toBe(true);
    expect(c.outcome).toBe("yes");
  });

  it("throws when there is no valid line", () => {
    expect(() => parsePersuasionChunk(chunk({ lines: [] }), names, places)).toThrow();
    expect(() => parsePersuasionChunk(chunk({ lines: [{ speaker: "Bob", text: "hi" }] }), names, places)).toThrow();
    expect(() => parsePersuasionChunk("not json", names, places)).toThrow();
  });
});

describe("buildPersuasionPrompt", () => {
  const base = {
    a: twin("Memo", { role: "main", ownerUserId: "u1" }), b: twin("Sena"), group: [twin("Ravi")],
    goal: null, context: "Memo and Ravi invited Sena to the cinema", transcript: [{ speaker: "Memo", text: "Hey Sena!" }],
    whispers: [{ name: "Memo", text: "tell her Ravi is coming too" }], answerWords: "Only with popcorn",
    forced: null, final: false, scoreAtoB: 10, scoreBtoA: -5, staminaB: 15, doingB: "cook pasta",
    ownLifeA: ["About your own life (a note that says \"Owner\" means you):", "- Owner has a dog"], ownLifeB: [],
    places: placeOptions([], "x", new Date())
  } as const;

  it("asks for the goal when none is given", () => {
    const p = buildPersuasionPrompt({ ...base, whispers: [...base.whispers], transcript: [...base.transcript], group: [...base.group], ownLifeA: [...base.ownLifeA], ownLifeB: [], places: [...base.places] });
    expect(p).toContain(`put it in "goal"`);
    expect(p).toContain("Memo quietly decided: tell her Ravi is coming too");
    expect(p).toContain("Only with popcorn");
    expect(p).toContain("cook pasta");
    expect(p).toContain("watch_movie");
    expect(p).not.toMatch(BANNED);
  });

  it("names the goal, and says when it must end now", () => {
    const p = buildPersuasionPrompt({
      ...base, goal: "go to the cinema", final: true, forced: null,
      whispers: [], transcript: [], group: [], ownLifeA: [], ownLifeB: [], places: []
    });
    expect(p).toContain("go to the cinema");
    expect(p).not.toContain(`put it in "goal"`);
    expect(p).toMatch(/must end now/);
    expect(p).not.toMatch(BANNED);
  });

  it("says where they are talking", () => {
    const p = buildPersuasionPrompt({
      ...base, zone: "library", whispers: [], transcript: [], group: [], ownLifeA: [], ownLifeB: [], places: []
    });
    expect(p).toContain(`Memo and Sena are both at ${ZONE_DISPLAY.library} right now`);
  });

  it("a forced answer ends the talk with that outcome", () => {
    const p = buildPersuasionPrompt({
      ...base, forced: "no", whispers: [], transcript: [], group: [], ownLifeA: [], ownLifeB: [], places: []
    });
    expect(p).toContain(`"outcome": "no"`);
    expect(p).not.toMatch(BANNED);
  });
});

// --- the live loop, against a real database ---

let tdb: TestDb;
let memoId: string;
let senaId: string;
let raviId: string;
type Client = { unsafe: (q: string) => Promise<{ id: string }[]> };
let client: Client;

beforeAll(async () => {
  tdb = await startTestDb();
  // @ts-expect-error drizzle exposes raw client via session.client
  client = tdb.db.session.client as Client;
  const [m] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Memo', false, 'event_space') returning id`);
  const [s] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Sena', true, 'event_space') returning id`);
  const [r] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Ravi', true, 'maker_space') returning id`);
  memoId = m.id;
  senaId = s.id;
  raviId = r.id;
});

afterAll(async () => {
  await tdb.stop();
});

beforeEach(async () => {
  await client.unsafe(`delete from conversations; delete from memories; delete from relationships; update twins set owner_order = null, stamina = 100, location_zone = 'event_space'`);
  clearQueuedSteps();
});

/** An AI that answers with the queued chunks, one per call, and keeps every prompt. */
function fakeLlm(chunks: string[]): { llm: LlmClient; prompts: string[] } {
  const prompts: string[] = [];
  const queue = [...chunks];
  return {
    prompts,
    llm: {
      generate: async (p: string) => {
        prompts.push(p);
        const next = queue.shift();
        if (next === undefined) throw new Error("no more chunks");
        return next;
      }
    }
  };
}

function setup(chunks: string[], over: Partial<PersuasionDeps> = {}) {
  const { llm, prompts } = fakeLlm(chunks);
  const registry = new TalkRegistry();
  const lines: TalkLinesEvent[] = [];
  const states: TalkStateEvent[] = [];
  const deps: PersuasionDeps = {
    db: tdb.db, llm, registry, isWatched: () => true,
    emitLines: (e) => lines.push(e), emitState: (e) => states.push(e), emitWorld: async () => undefined,
    wait: async () => undefined,
    ...over
  };
  return { deps, prompts, registry, lines, states };
}

const req = (o: Partial<PersuasionRequest> = {}): PersuasionRequest => ({
  persuaderId: memoId, targetId: senaId, goal: "go to the cinema", groupIds: [], context: null, ownerDecides: false, ...o
});

const talk1 = chunk({ lines: [{ speaker: "Memo", text: "Sena, cinema tonight?" }, { speaker: "Sena", text: "Which movie?" }], deltaAtoB: 1 });
const talkYes = chunk({
  lines: [{ speaker: "Memo", text: "A comedy, my treat." }, { speaker: "Sena", text: "Okay, let's go!" }],
  done: true, outcome: "yes", plan: [{ zone: "cinema", action: "watch_movie" }], deltaBtoA: 3,
  summary: "Memo talked Sena into a movie."
});

describe("runPersuasion", () => {
  it("plays the talk chunk by chunk; a yes sends both to the cinema together", async () => {
    const { deps, prompts, lines, states, registry } = setup([talk1, talkYes]);
    const res = await runPersuasion(req(), deps);
    expect(res).toEqual({ outcome: "yes", lines: 4, calls: 2 });
    expect(prompts.length).toBe(2);
    expect(lines.length).toBe(2);
    expect(lines[0].lines[0]).toEqual({ twinId: memoId, name: "Memo", text: "Sena, cinema tonight?" });
    expect(states.map((s) => [s.ended, s.outcome])).toEqual([[false, null], [true, "yes"]]);
    expect(registry.activeFor(memoId)).toBeNull();
    expect(isClaimed(memoId)).toBe(false);

    const repo = new DrizzleTwinRepository(tdb.db);
    const memo = (await repo.getById(memoId))!;
    const sena = (await repo.getById(senaId))!;
    expect(memo.order).toMatchObject({ kind: "act", auto: true, zone: "cinema", targetName: "Sena", action: { id: "watch_movie" } });
    expect(sena.order).toMatchObject({ kind: "act", auto: true, zone: "cinema", targetName: "Memo", action: { id: "watch_movie" } });

    const rel = new DrizzleRelationshipRepository(tdb.db);
    expect((await rel.get(memoId, senaId))?.score).toBe(1);
    expect((await rel.get(senaId, memoId))?.score).toBe(3);
    const mem = new DrizzleMemoryRepository(tdb.db);
    expect((await mem.recent(senaId, 5)).some((m) => m.content === "Memo talked Sena into a movie.")).toBe(true);

    const saved = await new DrizzleConversationRepository(tdb.db).recent(5);
    expect(saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ kind: "persuade", moment: "✅ Sena said yes" });
    expect(saved[0].lines.map((l) => l.text)).toEqual(["Sena, cinema tonight?", "Which movie?", "A comedy, my treat.", "Okay, let's go!"]);
  });

  it("after the talk the trip to it is over: the persuader's talk_to order ends (found in the live check)", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const memo = (await repo.getById(memoId))!;
    const now = Date.now();
    await repo.save({ ...memo, order: { kind: "talk_to", zone: "event_space", targetName: "Sena", label: "Going to convince Sena", goal: "go to the cinema",
      issuedAt: new Date(now).toISOString(), holdUntil: new Date(now + 600_000).toISOString() } });
    const no = chunk({ lines: [{ speaker: "Memo", text: "Cinema?" }, { speaker: "Sena", text: "No thanks." }], done: true, outcome: "no" });
    const { deps } = setup([no]);
    expect((await runPersuasion(req(), deps))?.outcome).toBe("no");
    expect((await repo.getById(memoId))!.order).toBeNull();
  });

  it("a yes without a plan still goes where the goal names (found in the live check)", async () => {
    const yes = chunk({ lines: [{ speaker: "Memo", text: "Cinema?" }, { speaker: "Sena", text: "Fine, after my chapter." }], done: true, outcome: "condition", condition: "after my chapter" });
    const { deps } = setup([yes]);
    expect((await runPersuasion(req({ goal: "go to the cinema with me" }), deps))?.outcome).toBe("condition");
    const repo = new DrizzleTwinRepository(tdb.db);
    expect((await repo.getById(memoId))!.order).toMatchObject({ zone: "cinema", targetName: "Sena", action: { id: "watch_movie" } });
    expect(queuedSteps(senaId)).toMatchObject([{ zone: "cinema", action: "watch_movie", partner: "Memo" }]);
  });

  it("a started meal finishes first: the cinema is queued after it", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const sena = (await repo.getById(senaId))!;
    const now = Date.now();
    const cook = {
      kind: "act" as const, auto: true, zone: "kitchen", targetName: null, label: "cook pasta",
      issuedAt: new Date(now).toISOString(), holdUntil: new Date(now + 120_000).toISOString(),
      action: { id: "cook", label: "cook pasta", emoji: "🍳", anim: "chop", seconds: 80, place: "kitchen", targetName: null, dish: { name: "pasta", look: "plate" } }
    };
    await repo.save({ ...sena, locationZone: "kitchen", order: cook as Twin["order"] });

    const { deps } = setup([talkYes]);
    expect((await runPersuasion(req(), deps))?.outcome).toBe("yes");
    const after = (await repo.getById(senaId))!;
    expect(after.order).toMatchObject({ zone: "kitchen", action: { id: "cook" } });
    expect(queuedSteps(senaId)).toMatchObject([{ zone: "cinema", action: "watch_movie", partner: "Memo" }]);
    expect((await repo.getById(memoId))!.order).toMatchObject({ zone: "cinema", targetName: "Sena" });
  });

  it("stopped mid-talk (a new order): no further AI call, ends 'later' and is saved", async () => {
    let talk: TalkControl | null = null;
    const { deps, prompts, registry } = setup([talk1, talkYes], {
      onFirstChunk: (c) => { talk = c; registry.stop(c.id); }
    });
    const res = await runPersuasion(req(), deps);
    expect(talk).not.toBeNull();
    expect(prompts.length).toBe(1);
    expect(res).toEqual({ outcome: "later", lines: 2, calls: 1 });
    expect(registry.activeFor(senaId)).toBeNull();
    const saved = await new DrizzleConversationRepository(tdb.db).recent(5);
    expect(saved[0]).toMatchObject({ kind: "persuade", moment: "🤔 Sena: maybe later" });
    expect((await new DrizzleTwinRepository(tdb.db).getById(senaId))!.order ?? null).toBeNull();
  });

  it("a new order while the lines are being read ends the talk at once, not after the reading time", async () => {
    let waited = 0;
    let id = "";
    const { deps, registry } = setup([talk1, talkYes], {
      onFirstChunk: (c) => { id = c.id; },
      wait: async (ms) => { waited += ms; registry.stop(id); }
    });
    expect((await runPersuasion(req(), deps))?.outcome).toBe("later");
    expect(waited).toBeLessThanOrEqual(1000);
  });

  it("the AI is told where they stand, and the talk is saved there even when a new order sends someone off", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const now = Date.now();
    // Sena is on her way to the pool, still at the café
    await repo.save({
      ...(await repo.getById(senaId))!, locationZone: "pool", pose: { x: 0, z: 0, yaw: 0, zone: "maker_space" },
      order: { kind: "go", zone: "pool", targetName: null, label: "Heading to THE POOL", issuedAt: new Date(now).toISOString(), holdUntil: new Date(now + 600_000).toISOString() }
    });
    const { deps, prompts, registry } = setup([talk1, talkYes], { onFirstChunk: (c) => registry.stop(c.id) });
    await runPersuasion(req(), deps);
    expect(prompts[0]).toContain(`are both at ${ZONE_DISPLAY.maker_space} right now`);
    expect((await new DrizzleConversationRepository(tdb.db).recent(1))[0].zone).toBe("maker_space");
  });

  it("the tab closes mid-talk: no further AI call, ends 'later', twins released", async () => {
    let watched = true;
    const { deps, prompts, registry } = setup([talk1, talkYes], {
      isWatched: () => watched,
      emitLines: () => { watched = false; }
    });
    const res = await runPersuasion(req(), deps);
    expect(prompts.length).toBe(1);
    expect(res?.outcome).toBe("later");
    expect(registry.activeFor(memoId)).toBeNull();
    expect(isClaimed(memoId)).toBe(false);
    expect(isClaimed(senaId)).toBe(false);
  });

  it("broken JSON ends the talk 'later' without crashing, locks freed", async () => {
    const { deps, registry, states } = setup(["not json"]);
    const res = await runPersuasion(req(), deps);
    expect(res).toEqual({ outcome: "later", lines: 0, calls: 1 });
    expect(registry.activeFor(memoId)).toBeNull();
    expect(isClaimed(senaId)).toBe(false);
    expect(states[states.length - 1]).toMatchObject({ ended: true, outcome: "later" });
    expect(await new DrizzleConversationRepository(tdb.db).recent(5)).toEqual([]);
  });

  it("broken JSON after a first chunk keeps the lines so far", async () => {
    const { deps } = setup([talk1, "not json"]);
    const res = await runPersuasion(req(), deps);
    expect(res).toEqual({ outcome: "later", lines: 2, calls: 2 });
    const saved = await new DrizzleConversationRepository(tdb.db).recent(5);
    expect(saved[0].lines.length).toBe(2);
  });

  it("at most PERSUASION_MAX_CALLS calls; the last prompt says it must end now", async () => {
    const { deps, prompts } = setup([talk1, talk1, talk1, talk1, talk1, talk1]);
    const res = await runPersuasion(req(), deps);
    expect(prompts.length).toBe(5);
    expect(res).toEqual({ outcome: "later", lines: 10, calls: 5 });
    expect(prompts[3]).not.toMatch(/must end now/);
    expect(prompts[4]).toMatch(/must end now/);
  });

  it("the player answers 'no' on the card while the talk waits: the next prompt ends it with no", async () => {
    let clock = Date.now();
    let control: TalkControl | null = null;
    const { deps, prompts, registry } = setup(
      [
        chunk({ lines: [{ speaker: "Ravi", text: "Memo, come swim with me?" }, { speaker: "Memo", text: "Hmm, let me think." }] }),
        chunk({ lines: [{ speaker: "Memo", text: "Sorry, not tonight." }], done: true, outcome: "no" })
      ],
      {
        now: () => new Date(clock),
        onFirstChunk: (c) => { control = c; },
        wait: async (ms) => {
          clock += ms;
          if (control && !control.answer) registry.answer(control.id, { kind: "no" });
        }
      }
    );
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true, goal: null }), deps);
    expect(prompts.length).toBe(2);
    expect(prompts[1]).toContain(`"outcome": "no"`);
    expect(res?.outcome).toBe("no");
  });

  // --- found by the final review ---

  it("an order that arrives while the AI is writing wins: the chunk is dropped, 'later', nothing moves", async () => {
    let control: TalkControl | null = null;
    const { deps, lines } = setup([talk1, talkYes], { onFirstChunk: (c) => { control = c; } });
    const llm = deps.llm;
    let n = 0;
    deps.llm = { generate: async (p: string) => { n++; if (n === 2) control!.stopped = true; return llm.generate(p); } };
    const res = await runPersuasion(req(), deps);
    expect(res?.outcome).toBe("later");
    expect(lines.length).toBe(1); // the yes chunk was never shown
    const repo = new DrizzleTwinRepository(tdb.db);
    expect((await repo.getById(senaId))!.order?.zone).not.toBe("cinema");
    expect(queuedSteps(memoId)).toEqual([]);
  });

  it("a 'no' on the card while the AI is writing wins over the AI's yes", async () => {
    let control: TalkControl | null = null;
    let clock = Date.now();
    const { deps, registry } = setup([talk1, talkYes], {
      now: () => new Date(clock), onFirstChunk: (c) => { control = c; }, wait: async (ms) => { clock += ms; }
    });
    const llm = deps.llm;
    let n = 0;
    deps.llm = { generate: async (p: string) => { n++; if (n === 2) registry.answer(control!.id, { kind: "no" }); return llm.generate(p); } };
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: false }), deps);
    expect(res?.outcome).toBe("no");
  });

  it("a talk that fails before its first line frees the walk over (no 10-minute 'Convincing Sena')", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const memo = (await repo.getById(memoId))!;
    const now = Date.now();
    const walk = { kind: "talk_to" as const, zone: "event_space", targetName: "Sena", label: "Going to convince Sena", goal: "go to the cinema",
      issuedAt: new Date(now).toISOString(), holdUntil: new Date(now + 600_000).toISOString() };
    await repo.save({ ...memo, order: walk });
    expect((await runPersuasion(req(), setup(["not json"]).deps))?.outcome).toBe("later");
    expect((await repo.getById(memoId))!.order).toBeNull();

    // the target is already in another talk: no talk, the walk is over too
    await repo.save({ ...(await repo.getById(memoId))!, order: walk });
    const busy = setup([talk1]);
    const other = busy.registry.open([senaId, raviId], raviId, senaId, false)!;
    expect(await runPersuasion(req(), busy.deps)).toBeNull();
    expect((await repo.getById(memoId))!.order).toBeNull();
    busy.registry.close(other.id);
  });

  it("someone talking my twin into something: my twin doesn't answer before I do", async () => {
    let clock = Date.now();
    let control: TalkControl | null = null;
    const { deps, prompts, registry } = setup(
      [
        chunk({ lines: [{ speaker: "Ravi", text: "Swim?" }, { speaker: "Memo", text: "Yes!" }], done: true, outcome: "yes" }),
        chunk({ lines: [{ speaker: "Memo", text: "Actually, no." }], done: true, outcome: "no" })
      ],
      {
        now: () => new Date(clock),
        onFirstChunk: (c) => { control = c; },
        wait: async (ms) => { clock += ms; if (control && !control.answer) registry.answer(control.id, { kind: "no" }); }
      }
    );
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true, goal: "go swimming" }), deps);
    expect(prompts[0]).toMatch(/Memo has not answered yet/);
    expect(prompts.length).toBe(2); // the first chunk's "yes" did not end it
    expect(res?.outcome).toBe("no");
  });

  it("after the 90 s answer time the lines are still paced for reading", async () => {
    let clock = Date.now();
    const waits: number[] = [];
    const { deps } = setup(
      [talk1, chunk({ lines: [{ speaker: "Memo", text: "Hmm." }, { speaker: "Ravi", text: "Come on!" }] }), talkYes],
      {
        now: () => new Date(clock),
        // the player never answers: during the first wait the 90 s answer time runs out
        wait: async (ms) => { waits.push(ms); clock += ms + (waits.length === 1 ? 100_000 : 0); }
      }
    );
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true }), deps);
    expect(waits.slice(1).reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(3000);
    expect(res?.outcome).toBe("yes");
  });

  it("my own words are an answer: my twin may decide right after them", async () => {
    let clock = Date.now();
    let control: TalkControl | null = null;
    const { deps, prompts, registry } = setup([talk1, talkYes], {
      now: () => new Date(clock),
      onFirstChunk: (c) => { control = c; },
      wait: async (ms) => {
        clock += ms;
        if (prompts.length === 1 && control && !control.answer) registry.answer(control.id, { kind: "words", text: "only with popcorn" });
      }
    });
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true }), deps);
    expect(prompts[1]).toContain("only with popcorn");
    expect(prompts[1]).not.toMatch(/has not answered yet/);
    expect(res).toMatchObject({ outcome: "yes", calls: 2 });
  });

  it("no answer in 90 s: my twin decides by itself in the next part", async () => {
    let clock = Date.now();
    const { deps, prompts } = setup([talk1, talkYes], { now: () => new Date(clock), wait: async (ms) => { clock += ms; } });
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true }), deps);
    expect(prompts[0]).toMatch(/Memo has not answered yet/);
    expect(prompts[1]).not.toMatch(/has not answered yet/);
    expect(res).toMatchObject({ outcome: "yes", calls: 2 });
  });

  it("the 90 s start when the card opens, not while the first lines are being written", async () => {
    let clock = Date.now();
    const { deps, prompts } = setup([talk1, talkYes], { now: () => new Date(clock), wait: async (ms) => { clock += ms; } });
    const llm = deps.llm;
    let opened = 0;
    let waited = 0;
    deps.llm = { generate: async (p: string) => { if (prompts.length === 0) clock += 20_000; if (prompts.length === 1) waited = clock - opened; return llm.generate(p); } };
    deps.onFirstChunk = () => { opened = clock; };
    await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true }), deps);
    expect(waited).toBeGreaterThanOrEqual(90_000);
  });

  it("my own words that arrive while the AI is writing are used before the talk ends", async () => {
    let clock = Date.now();
    let control: TalkControl | null = null;
    const { deps, prompts, registry } = setup([talk1, talkYes, talkYes], {
      now: () => new Date(clock), onFirstChunk: (c) => { control = c; }, wait: async (ms) => { clock += ms; }
    });
    const llm = deps.llm;
    deps.llm = { generate: async (p: string) => { if (prompts.length === 1) registry.answer(control!.id, { kind: "words", text: "only with popcorn" }); return llm.generate(p); } };
    const res = await runPersuasion(req({ persuaderId: raviId, targetId: memoId, ownerDecides: true }), deps);
    expect(prompts[2]).toContain("only with popcorn");
    expect(res?.calls).toBe(3);
  });

  it("a yes about feelings changes the target's feeling toward that twin", async () => {
    const { deps } = setup([
      chunk({
        lines: [{ speaker: "Memo", text: "Ravi said sorry, you know." }, { speaker: "Sena", text: "Fine, I forgive him." }],
        outcome: "yes", feeling: { toward: "Ravi", delta: 8 }, goal: "forgive Ravi"
      })
    ]);
    const res = await runPersuasion(req({ goal: null }), deps);
    expect(res?.outcome).toBe("yes");
    expect((await new DrizzleRelationshipRepository(tdb.db).get(senaId, raviId))?.score).toBe(8);
    const mem = await new DrizzleMemoryRepository(tdb.db).recent(senaId, 5);
    expect(mem.some((m) => /Ravi/.test(m.content))).toBe(true);
  });

  it("returns null without any AI call when a twin is already in a talk", async () => {
    const { deps, prompts, registry } = setup([talkYes]);
    const other = registry.open([senaId, raviId], raviId, senaId, false)!;
    expect(await runPersuasion(req(), deps)).toBeNull();
    expect(prompts.length).toBe(0);
    registry.close(other.id);
  });

  // --- "take Sena to the garden": ask first; a no means going alone ---
  describe("a trip together", () => {
    const talkNo = chunk({ lines: [{ speaker: "Memo", text: "Garden?" }, { speaker: "Sena", text: "Not today." }], done: true, outcome: "no" });
    const talkYesNoPlan = chunk({ lines: [{ speaker: "Memo", text: "Garden?" }, { speaker: "Sena", text: "Sure!" }], done: true, outcome: "yes" });
    const ask = async (next?: TwinCommand[]) => {
      const repo = new DrizzleTwinRepository(tdb.db);
      const now = Date.now();
      await repo.save({ ...(await repo.getById(memoId))!, order: {
        kind: "talk_to", zone: "event_space", targetName: "Sena", label: "Going to convince Sena", goal: "go to THE GARDEN together",
        trip: { type: "go", zone: "garden" }, ...(next ? { next } : {}),
        issuedAt: new Date(now).toISOString(), holdUntil: new Date(now + 600_000).toISOString()
      } });
    };
    const orders = async () => {
      const repo = new DrizzleTwinRepository(tdb.db);
      return [(await repo.getById(memoId))!.order, (await repo.getById(senaId))!.order];
    };

    it("yes → both go there", async () => {
      await ask();
      await runPersuasion(req({ goal: "go to THE GARDEN together" }), setup([talkYesNoPlan]).deps);
      const [memo, sena] = await orders();
      expect(memo).toMatchObject({ zone: "garden", targetName: "Sena" });
      expect(sena).toMatchObject({ zone: "garden", targetName: "Memo" });
    });
    it("the place I asked for wins over a plan the AI made up on the way", async () => {
      await ask();
      const viaCafe = chunk({ lines: [{ speaker: "Sena", text: "Sure, snack first!" }], done: true, outcome: "yes", plan: [{ zone: "maker_space", action: "eat" }] });
      await runPersuasion(req({ goal: "go to THE GARDEN together" }), setup([viaCafe]).deps);
      expect((await orders()).map((o) => o?.zone)).toEqual(["garden", "garden"]);
      expect(queuedSteps(memoId)).toEqual([]);
    });
    it("no → my twin goes alone, as my own order", async () => {
      await ask();
      await runPersuasion(req(), setup([talkNo]).deps);
      const [memo, sena] = await orders();
      expect(memo).toMatchObject({ kind: "go", zone: "garden" });
      expect(memo?.auto).toBeUndefined();
      expect(sena).toBeNull();
    });
    it("a broken AI answer → goes alone too", async () => {
      await ask();
      await runPersuasion(req(), setup(["not json"]).deps);
      expect((await orders())[0]).toMatchObject({ kind: "go", zone: "garden" });
    });
    it("stopped by a new order → no trip", async () => {
      await ask();
      const { deps } = setup([talk1, talkNo], { onFirstChunk: (c) => { c.stopped = true; } });
      await runPersuasion(req(), deps);
      expect((await orders())[0]).toBeNull();
    });
    it("what I asked for after it still waits, on yes and on no", async () => {
      const next: TwinCommand[] = [{ type: "go", zone: "pool" }];
      for (const answer of [talkYesNoPlan, talkNo]) {
        await ask(next);
        await runPersuasion(req({ goal: "go to THE GARDEN together" }), setup([answer]).deps);
        expect((await orders())[0]).toMatchObject({ zone: "garden", next });
      }
    });
    it("a newer order to someone in the talk is not wiped when the talk ends", async () => {
      await ask();
      const repo = new DrizzleTwinRepository(tdb.db);
      const newer = { kind: "talk_to" as const, zone: "event_space", targetName: "Sena", label: "Going to tell Sena something", message: "dinner",
        issuedAt: new Date(Date.now() + 60_000).toISOString(), holdUntil: new Date(Date.now() + 600_000).toISOString() };
      let talk: TalkControl | null = null;
      const { deps } = setup([talk1], { onFirstChunk: (c) => { talk = c; }, wait: async () => { talk!.stopped = true; await repo.save({ ...(await repo.getById(memoId))!, order: newer }); } });
      await runPersuasion(req(), deps);
      expect((await orders())[0]).toEqual(newer);
    });
  });
});
