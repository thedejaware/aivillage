import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  INVITE_ANSWER_MS, INVITE_DECIDED_SHOW_MS, INVITE_GAP_MS, findAction, invitationText,
  type InvitationView, type LlmClient, type OwnerOrder, type Relationship, type Twin
} from "@aivillage/shared";
import { startTestDb, type TestDb } from "../db/helpers.js";
import {
  InvitationBox, applyInvitationAnswer, chooseInvitation, decideByItself, mainCanBeInvited, startInvitation
} from "../../src/sim/invitations.js";
import { isTiring } from "../../src/sim/activity.js";
import { claimTwins, releaseTwins } from "../../src/sim/twinLocks.js";
import { clearQueuedSteps, queuedSteps } from "../../src/sim/stepQueue.js";
import { DrizzleTwinRepository } from "../../src/db/twinRepository.js";
import { DrizzleRelationshipRepository } from "../../src/db/relationshipRepository.js";
import { DrizzleConversationRepository } from "../../src/db/conversationRepository.js";
import { DrizzleMemoryRepository } from "../../src/db/memoryRepository.js";

const NOW = new Date("2026-10-24T12:00:00Z");
const inMs = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

function twin(over: Partial<Twin> = {}): Twin {
  return {
    id: "t1", ownerUserId: null, role: "villager", name: "Sena", traits: [], goals: [],
    avatarSpriteUrl: null, skills: { building: 0, coding: 0, art: 0, social: 0 }, reputation: 0,
    locationZone: "maker_space", energy: 5, energyUpdatedAt: NOW.toISOString(), isNpc: false,
    stamina: 80, order: null, active: true, ...over
  };
}
const order = (o: Partial<OwnerOrder>): OwnerOrder =>
  ({ kind: "act", zone: "maker_space", targetName: null, label: "x", issuedAt: NOW.toISOString(), holdUntil: inMs(60_000), ...o }) as OwnerOrder;
const rel = (from: string, to: string, score: number): Relationship => ({ fromTwinId: from, toTwinId: to, score, updatedAt: NOW.toISOString() });

/** a few deterministic "random" streams */
const seq = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
};

const card = (over: Partial<Pick<InvitationView, "fromTwinIds" | "fromNames" | "zone" | "action" | "text">> = {}) => ({
  kind: "invite" as const,
  fromTwinIds: ["s"],
  fromNames: ["Sena"],
  text: "Sena is going to the cinema. Join?",
  zone: "cinema",
  action: "watch_movie",
  ...over
});

// --- The card box (fake timers) ---

describe("InvitationBox", () => {
  let clock = NOW.getTime();
  beforeEach(() => {
    vi.useFakeTimers();
    clock = NOW.getTime();
  });
  afterEach(() => vi.useRealTimers());
  const advance = (ms: number) => {
    clock += ms;
    vi.advanceTimersByTime(ms);
  };

  it("one card at a time; a decided card shows for 6 s, then goes away", () => {
    const emit = vi.fn();
    const box = new InvitationBox(emit, () => new Date(clock));
    expect(box.canOpen()).toBe(true);
    const v = box.open(card(), () => {});
    expect(v.decideAt).toBe(new Date(clock + INVITE_ANSWER_MS).toISOString());
    expect(v.decided).toBeNull();
    expect(emit).toHaveBeenLastCalledWith(v);
    expect(box.current()).toEqual(v);
    expect(box.canOpen()).toBe(false);

    const decided = box.decide(v.id, { by: "you", answer: "yes", text: "✅ going" });
    expect(decided?.decided).toEqual({ by: "you", answer: "yes", text: "✅ going" });
    expect(emit).toHaveBeenLastCalledWith(decided);
    expect(box.decide(v.id, { by: "you", answer: "no", text: "x" })).toBeNull(); // already decided
    advance(INVITE_DECIDED_SHOW_MS - 1);
    expect(box.current()).not.toBeNull();
    advance(1);
    expect(emit).toHaveBeenLastCalledWith(null);
    expect(box.current()).toBeNull();
    box.stop();
  });

  it("a second card waits 180 s from the last one", () => {
    const box = new InvitationBox(() => {}, () => new Date(clock));
    const v = box.open(card(), () => {});
    box.decide(v.id, { by: "you", answer: "no", text: "no" });
    advance(INVITE_DECIDED_SHOW_MS);
    expect(box.current()).toBeNull();
    expect(box.canOpen()).toBe(false);
    advance(INVITE_GAP_MS - INVITE_DECIDED_SHOW_MS - 1);
    expect(box.canOpen()).toBe(false);
    advance(1);
    expect(box.canOpen()).toBe(true);
    box.stop();
  });

  it("clear takes the card away at once, without an answer, and a new one can open right after", () => {
    const emit = vi.fn();
    const box = new InvitationBox(emit, () => new Date(clock));
    const onTimeout = vi.fn();
    box.open(card(), onTimeout);
    box.clear();
    expect(box.current()).toBeNull();
    expect(emit).toHaveBeenLastCalledWith(null);
    expect(box.canOpen()).toBe(true);
    advance(INVITE_ANSWER_MS * 2);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("no answer for 90 s → onTimeout once; decide cancels it", () => {
    const box = new InvitationBox(() => {}, () => new Date(clock));
    const onTimeout = vi.fn();
    const v = box.open(card(), onTimeout);
    advance(INVITE_ANSWER_MS - 1);
    expect(onTimeout).not.toHaveBeenCalled();
    advance(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout.mock.calls[0][0].id).toBe(v.id);
    advance(INVITE_ANSWER_MS * 3);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    box.stop();

    const box2 = new InvitationBox(() => {}, () => new Date(clock));
    const onTimeout2 = vi.fn();
    const v2 = box2.open(card(), onTimeout2);
    box2.decide(v2.id, { by: "you", answer: "yes", text: "yes" });
    advance(INVITE_ANSWER_MS * 2);
    expect(onTimeout2).not.toHaveBeenCalled();
    box2.stop();
  });

  it("retext: the decided card shows the real result (e.g. \"Sena left the village\")", () => {
    const emit = vi.fn();
    const box = new InvitationBox(emit, () => new Date(clock));
    const v = box.open({ kind: "invite", fromTwinIds: ["s"], fromNames: ["Sena"], text: "x", zone: null, action: null }, () => {});
    box.retext(v.id, "too early"); // not decided yet: nothing
    expect(box.current()!.decided).toBeNull();
    box.decide(v.id, { by: "you", answer: "yes", text: "Yes" });
    box.retext(v.id, "Sena left the village");
    expect(box.current()!.decided).toEqual({ by: "you", answer: "yes", text: "Sena left the village" });
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ decided: expect.objectContaining({ text: "Sena left the village" }) }));
    box.stop();
  });

  it("an unknown id is not decided", () => {
    const box = new InvitationBox(() => {}, () => new Date(clock));
    box.open(card(), () => {});
    expect(box.decide("nope", { by: "you", answer: "yes", text: "x" })).toBeNull();
    box.stop();
  });
});

// --- Pure rules ---

describe("mainCanBeInvited", () => {
  const main = (over: Partial<Twin> = {}) => twin({ id: "m", name: "Memo", role: "main", ownerUserId: "u1", ...over });

  it("free, or doing its own thing → yes", () => {
    expect(mainCanBeInvited(main(), NOW, false)).toBe(true);
    expect(mainCanBeInvited(main({ order: order({ auto: true }) }), NOW, false)).toBe(true);
  });

  it("asleep, at home getting energy back, under a player order, or in a talk → no", () => {
    const sleep = findAction("sleep")!;
    expect(mainCanBeInvited(main({ order: order({ auto: true, zone: "home", action: { ...sleep, targetName: null } as OwnerOrder["action"] }) }), NOW, false)).toBe(false);
    expect(
      mainCanBeInvited(
        main({ locationZone: "home", stamina: 40, order: order({ auto: true, zone: "home", energyTo: 100, arrivedAt: inMs(-10_000) }) }),
        NOW, false
      )
    ).toBe(false);
    expect(mainCanBeInvited(main({ order: order({}) }), NOW, false)).toBe(false);
    expect(mainCanBeInvited(main(), NOW, true)).toBe(false);
  });

  it("in the middle of a meal → no (a started meal always finishes; found by the final review)", () => {
    const cook = findAction("cook")!;
    expect(mainCanBeInvited(main({ order: order({ auto: true, zone: "kitchen", action: { ...cook, targetName: null } as OwnerOrder["action"] }) }), NOW, false)).toBe(false);
  });
});

describe("chooseInvitation", () => {
  const main = twin({ id: "m", name: "Memo", role: "main", ownerUserId: "u1" });
  const sena = twin({ id: "s", name: "Sena" });
  const omar = twin({ id: "o", name: "Omar" });

  it("a rival (score −30) never invites", () => {
    const rels = [rel("s", "m", 10), rel("o", "m", -30)];
    for (let i = 1; i <= 40; i++) {
      const r = chooseInvitation(main, [main, sena, omar], rels, NOW, seq(i));
      expect(r).not.toBeNull();
      expect(r!.inviters.map((t) => t.id)).toEqual(["s"]);
    }
    expect(chooseInvitation(main, [main, omar], rels, NOW, seq(1))).toBeNull();
  });

  it("picks a place with room and its main action", () => {
    for (let i = 1; i <= 40; i++) {
      const r = chooseInvitation(main, [main, sena, omar], [], NOW, seq(i))!;
      expect(r.inviters.length).toBeGreaterThanOrEqual(1);
      expect(r.inviters.length).toBeLessThanOrEqual(2);
      expect(r.zone).not.toBe("home");
      expect(r.action).toBeTruthy();
    }
    // the stage fits one: never chosen for a group
    for (let i = 1; i <= 40; i++) expect(chooseInvitation(main, [main, sena, omar], [], NOW, seq(i))!.zone).not.toBe("plaza");
  });

  it("a tired main twin is never invited to the gym (or anything tiring)", () => {
    const tired = { ...main, stamina: 10 };
    for (let i = 1; i <= 60; i++) {
      const r = chooseInvitation(tired, [tired, sena, omar], [], NOW, seq(i))!;
      expect(r.zone).not.toBe("gym");
      expect(isTiring(findAction(r.action) ?? null, r.zone)).toBe(false);
    }
  });

  it("null when nobody is free", () => {
    const busy = twin({ id: "s", name: "Sena", order: order({}) }); // the player's order
    const tired = twin({ id: "o", name: "Omar", stamina: 5 });
    expect(chooseInvitation(main, [main, busy, tired], [], NOW, seq(1))).toBeNull();
    claimTwins(["s"]);
    expect(chooseInvitation(main, [main, sena], [], NOW, seq(1))).toBeNull();
    releaseTwins(["s"]);
    expect(chooseInvitation(main, [main], [], NOW, seq(1))).toBeNull();
  });
});

// --- With a database ---

let tdb: TestDb;
let memoId: string;
let senaId: string;
let raviId: string;
let client: { unsafe: (q: string) => Promise<{ id: string }[]> };

beforeAll(async () => {
  tdb = await startTestDb();
  // @ts-expect-error drizzle exposes raw client via session.client
  client = tdb.db.session.client;
  const [u] = await client.unsafe(`insert into users (email) values ('memo@example.com') returning id`);
  const [m] = await client.unsafe(
    `insert into twins (name, owner_user_id, role, location_zone, traits) values ('Memo', '${u.id}', 'main', 'maker_space', '["curious"]') returning id`
  );
  const [s] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Sena', true, 'event_space') returning id`);
  const [r] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Ravi', true, 'garden') returning id`);
  memoId = m.id;
  senaId = s.id;
  raviId = r.id;
});

afterAll(async () => {
  await tdb.stop();
});

/** everyone free and rested again */
async function reset(): Promise<void> {
  const repo = new DrizzleTwinRepository(tdb.db);
  for (const t of await repo.listAll()) await repo.save({ ...t, order: null, stamina: 100 });
  clearQueuedSteps();
}

const score = async (from: string, to: string) => (await new DrizzleRelationshipRepository(tdb.db).get(from, to))?.score ?? 0;
const getTwin = async (id: string) => (await new DrizzleTwinRepository(tdb.db).getById(id))!;
const spyLlm = (answer: string) => {
  const prompts: string[] = [];
  const llm: LlmClient & { prompts: string[] } = { prompts, generate: vi.fn(async (p: string) => { prompts.push(p); return answer; }) };
  return llm;
};
const inv = (over: Partial<InvitationView> = {}): InvitationView => ({
  id: randomUUID(),
  kind: "invite",
  fromTwinIds: [senaId, raviId],
  fromNames: ["Sena", "Ravi"],
  text: "Sena and Ravi are going to the cinema. Join?",
  zone: "cinema",
  action: "watch_movie",
  createdAt: NOW.toISOString(),
  decideAt: inMs(INVITE_ANSWER_MS),
  decided: null,
  ...over
});

describe("decideByItself", () => {
  beforeEach(reset);

  it("under a player order → declines, no AI call (Review Focus 5)", async () => {
    const memo = { ...(await getTwin(memoId)), order: order({ auto: false, holdUntil: new Date(Date.now() + 60_000).toISOString() }) };
    const llm = spyLlm(JSON.stringify({ accept: true, line: "Yes!" }));
    const r = await decideByItself(memo, inv(), llm, tdb.db, new Date());
    expect(r).toEqual({ accept: false, line: "I can't right now — maybe next time!" });
    expect(llm.generate).not.toHaveBeenCalled();
  });

  it("no AI: accepts friends when rested, declines when feelings are low", async () => {
    const memo = await getTwin(memoId);
    expect((await decideByItself(memo, inv(), null, tdb.db, new Date())).accept).toBe(true);
    await new DrizzleRelationshipRepository(tdb.db).applyDelta(memoId, senaId, -40);
    expect((await decideByItself(memo, inv(), null, tdb.db, new Date())).accept).toBe(false);
    await new DrizzleRelationshipRepository(tdb.db).applyDelta(memoId, senaId, 40);
  });

  it("no AI: too tired for something tiring → declines", async () => {
    const memo = { ...(await getTwin(memoId)), stamina: 10 };
    const r = await decideByItself(memo, inv({ zone: "gym", action: "work_out" }), null, tdb.db, new Date());
    expect(r.accept).toBe(false);
  });

  it("one AI call in first person, never about an owner", async () => {
    const memo = await getTwin(memoId);
    const llm = spyLlm(`Sure: {"accept": false, "line": "I'd rather stay at the café a bit longer."}`);
    const r = await decideByItself(memo, inv(), llm, tdb.db, new Date());
    expect(r).toEqual({ accept: false, line: "I'd rather stay at the café a bit longer." });
    expect(llm.generate).toHaveBeenCalledTimes(1);
    expect(llm.prompts[0]).toContain("Memo");
    expect(llm.prompts[0]).toContain("Sena");
    expect(llm.prompts[0]).toContain("the cinema");
    expect(llm.prompts[0]).not.toMatch(/owner/i);
  });

  it("the AI fails → the rule decides", async () => {
    const memo = await getTwin(memoId);
    const r = await decideByItself(memo, inv(), spyLlm("not json"), tdb.db, new Date());
    expect(r.accept).toBe(true);
    expect(r.line).toBeTruthy();
  });
});

describe("applyInvitationAnswer", () => {
  beforeEach(reset);

  it("yes → everyone goes to the cinema together; feelings +3 both ways; saved as an invite talk", async () => {
    const before = [await score(memoId, senaId), await score(senaId, memoId), await score(memoId, raviId)];
    const v = inv();
    const text = await applyInvitationAnswer(tdb.db, v, true, new Date(), "Count me in!");
    expect(text).toContain("cinema");

    const memo = await getTwin(memoId);
    expect(memo.order?.zone).toBe("cinema");
    expect(memo.order?.action?.id).toBe("watch_movie");
    expect(memo.order?.auto).toBe(true);
    expect(["Sena", "Ravi"]).toContain(memo.order?.targetName);
    expect(memo.locationZone).toBe("cinema");
    for (const id of [senaId, raviId]) {
      const t = await getTwin(id);
      expect(t.order?.zone).toBe("cinema");
      expect(t.order?.targetName).toBe("Memo");
    }
    expect(memo.order?.story?.text).toBe("Memo joined Sena and Ravi to watch a movie at the cinema.");
    expect((await getTwin(senaId)).order?.story?.text).toBe("Memo joined Sena to watch a movie at the cinema.");
    expect((await new DrizzleMemoryRepository(tdb.db).recent(memoId, 20)).filter((m) => m.content.includes("joined"))).toEqual([]);
    expect(await score(memoId, senaId)).toBe(before[0] + 3);
    expect(await score(senaId, memoId)).toBe(before[1] + 3);
    expect(await score(memoId, raviId)).toBe(before[2] + 3);

    const [saved] = await new DrizzleConversationRepository(tdb.db).recent(1);
    expect(saved.kind).toBe("invite");
    expect(saved.zone).toBe("cinema");
    expect(saved.lines).toEqual([
      { speaker: "Sena", text: v.text },
      { speaker: "Memo", text: "Count me in!" }
    ]);
    expect(saved.moment).toBe(text);
  });

  it("a main twin that is cooking keeps its meal; the cinema is queued after it", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const cook = findAction("cook")!;
    const now = new Date();
    const cooking: OwnerOrder = {
      kind: "act", auto: true, zone: "kitchen", targetName: null, label: "cook pasta",
      issuedAt: now.toISOString(), holdUntil: new Date(now.getTime() + 200_000).toISOString(),
      action: { ...cook, targetName: null, dish: { name: "pasta", look: "pasta" } } as OwnerOrder["action"]
    };
    await repo.save({ ...(await getTwin(memoId)), locationZone: "kitchen", order: cooking });
    await applyInvitationAnswer(tdb.db, inv(), true, now);
    const memo = await getTwin(memoId);
    expect(memo.order?.action?.id).toBe("cook");
    expect(memo.order?.zone).toBe("kitchen");
    expect(queuedSteps(memoId)[0]).toMatchObject({ zone: "cinema", action: "watch_movie" });
    expect((await getTwin(senaId)).order?.zone).toBe("cinema"); // the others go now
  });

  it("a tired main twin sleeps first, then goes", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    await repo.save({ ...(await getTwin(memoId)), stamina: 10 });
    await applyInvitationAnswer(tdb.db, inv({ zone: "gym", action: "work_out" }), true, new Date());
    const q = queuedSteps(memoId);
    expect(q.map((s) => s.action)).toEqual(["sleep", "work_out"]);
    expect((await getTwin(memoId)).order?.zone).not.toBe("gym");
  });

  it("no → the others go without the main twin; inviter → main −2", async () => {
    const before = await score(senaId, memoId);
    const text = await applyInvitationAnswer(tdb.db, inv(), false, new Date(), "Not today.");
    expect(text).toContain("without you");
    expect((await getTwin(memoId)).order ?? null).toBeNull();
    expect((await getTwin(senaId)).order?.zone).toBe("cinema");
    expect((await getTwin(raviId)).order?.zone).toBe("cinema");
    expect(await score(senaId, memoId)).toBe(before - 2);
    const [saved] = await new DrizzleConversationRepository(tdb.db).recent(1);
    expect(saved.kind).toBe("invite");
    expect(saved.lines[1]).toEqual({ speaker: "Memo", text: "Not today." });
  });

  it("an inviter left the village → no crash, the others still go (Review Focus 4)", async () => {
    const [k] = await client.unsafe(`insert into twins (name, is_npc) values ('Kai', true) returning id`);
    await client.unsafe(`delete from twins where id = '${k.id}'`);
    const v = inv({ fromTwinIds: [k.id, raviId], fromNames: ["Kai", "Ravi"], text: "Kai and Ravi are going to the cinema. Join?" });
    await expect(applyInvitationAnswer(tdb.db, v, true, new Date())).resolves.toBeTypeOf("string");
    const memo = await getTwin(memoId);
    expect(memo.order?.zone).toBe("cinema");
    expect(memo.order?.targetName).toBe("Ravi");
    expect((await getTwin(raviId)).order?.zone).toBe("cinema");
  });

  it("every inviter left → \"Sena left the village\", nothing moves (Review Focus 4)", async () => {
    const [gone] = await client.unsafe(`insert into twins (name, is_npc) values ('Sena', true) returning id`);
    await client.unsafe(`delete from twins where id = '${gone.id}'`);
    const savedBefore = (await new DrizzleConversationRepository(tdb.db).recent(50)).length;
    const v = inv({ fromTwinIds: [gone.id], fromNames: ["Sena"], text: "Sena is going to the cinema. Join?" });
    expect(await applyInvitationAnswer(tdb.db, v, true, new Date())).toBe("Sena left the village");
    expect((await getTwin(memoId)).order ?? null).toBeNull();
    expect((await new DrizzleConversationRepository(tdb.db).recent(50)).length).toBe(savedBefore);
  });
});

describe("startInvitation", () => {
  beforeEach(reset);

  /** a box that hands the test its timeout, so the 90 s are skipped */
  class TestBox extends InvitationBox {
    fire: ((v: InvitationView) => void) | null = null;
    override open(v: Parameters<InvitationBox["open"]>[0], onTimeout: (v: InvitationView) => void): InvitationView {
      this.fire = onTimeout;
      return super.open(v, onTimeout);
    }
  }
  const deps = (llm: LlmClient | null, over: Partial<Parameters<typeof startInvitation>[1]> = {}) => ({
    db: tdb.db, llm, now: () => new Date(), random: seq(7), inTalk: () => false, ...over
  });

  it("opens a card; the inviters already head there; no answer → the twin decides itself", async () => {
    const emit = vi.fn();
    const box = new TestBox(emit);
    const llm = spyLlm(JSON.stringify({ accept: true, line: "Oh, I'd love that!" }));
    expect(await startInvitation(box, deps(llm))).toBe(true);
    const v = box.current()!;
    expect(v.kind).toBe("invite");
    expect(v.fromTwinIds).not.toContain(memoId);
    const place = v.zone!;
    expect(v.text).toBe(invitationText(v.fromNames, (await import("@aivillage/shared")).placeOf(place)!.label));
    for (const id of v.fromTwinIds) expect((await getTwin(id)).order?.zone).toBe(place);
    expect(llm.generate).not.toHaveBeenCalled(); // nothing until the 90 s pass

    box.fire!(v);
    await vi.waitFor(() => expect(box.current()?.decided).not.toBeNull());
    expect(box.current()!.decided).toMatchObject({ by: "twin", answer: "yes" });
    expect(llm.generate).toHaveBeenCalledTimes(1);
    expect((await getTwin(memoId)).order?.zone).toBe(place);
    box.stop();
  });

  it("the twin's own decision claims the card before it changes anything (no double answer; found by the final review)", async () => {
    const emits: (InvitationView | null)[] = [];
    const box = new TestBox((v) => emits.push(v));
    const llm = spyLlm(JSON.stringify({ accept: true, line: "Oh, I'd love that!" }));
    expect(await startInvitation(box, deps(llm))).toBe(true);
    const v = box.current()!;
    box.fire!(v);
    await vi.waitFor(() => expect(box.current()?.decided?.text).toMatch(/Going to/));
    const decided = emits.filter((e) => e?.decided).map((e) => e!.decided!.text);
    expect(decided[0]).toBe("Oh, I'd love that!"); // claimed first
    expect(decided[decided.length - 1]).toMatch(/^✅ Going to .* — "Oh, I'd love that!"$/);
    expect(box.decide(v.id, { by: "you", answer: "no", text: "No" })).toBeNull(); // a late click can't apply a second answer
    box.stop();
  });

  it("the player answered first → the twin's own decision changes nothing", async () => {
    const box = new TestBox(() => {});
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const llm: LlmClient = { generate: vi.fn(async () => { await gate; return JSON.stringify({ accept: true, line: "Yes!" }); }) };
    expect(await startInvitation(box, deps(llm))).toBe(true);
    const v = box.current()!;
    box.fire!(v);
    box.decide(v.id, { by: "you", answer: "no", text: "no" });
    release();
    await new Promise((r) => setTimeout(r, 300));
    expect(box.current()!.decided).toMatchObject({ by: "you", answer: "no" });
    expect((await getTwin(memoId)).order ?? null).toBeNull();
    box.stop();
  });

  it("nobody watching at the timeout → the rule decides, no AI call", async () => {
    const box = new TestBox(() => {});
    const llm = spyLlm(JSON.stringify({ accept: false, line: "No." }));
    expect(await startInvitation(box, deps(llm, { isWatched: () => false }))).toBe(true);
    box.fire!(box.current()!);
    await vi.waitFor(() => expect(box.current()?.decided).not.toBeNull());
    expect(llm.generate).not.toHaveBeenCalled();
    box.stop();
  });

  it("false when the main twin can't be invited, or the box is busy", async () => {
    const repo = new DrizzleTwinRepository(tdb.db);
    const box = new TestBox(() => {});
    expect(await startInvitation(box, deps(null, { inTalk: (id) => id === memoId }))).toBe(false);
    const now = new Date();
    await repo.save({ ...(await getTwin(memoId)), order: order({ issuedAt: now.toISOString(), holdUntil: new Date(now.getTime() + 60_000).toISOString() }) });
    expect(await startInvitation(box, deps(null))).toBe(false);
    expect(box.current()).toBeNull();
    await reset();
    expect(await startInvitation(box, deps(null))).toBe(true);
    expect(await startInvitation(box, deps(null))).toBe(false); // one card at a time
    box.stop();
  });
});
