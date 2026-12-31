import { describe, it, expect } from "vitest";
import { ZONE_DISPLAY } from "@aivillage/shared";
import type { Twin, LlmClient } from "@aivillage/shared";
import { buildConversePrompt, parseConversation, converse } from "../../src/sim/conversation.js";

const makeTwin = (name: string, traits: string[], goals: string[]): Twin => ({
  id: `id-${name.toLowerCase()}`,
  ownerUserId: "u1",
  name,
  traits,
  goals,
  avatarSpriteUrl: null,
  skills: { building: 0, coding: 0, art: 0, social: 3 },
  reputation: 0,
  locationZone: "plaza",
  energy: 5,
  energyUpdatedAt: "2026-07-05T00:00:00.000Z",
  isNpc: false,
});

const fakeLlm = (out: string): LlmClient => ({ generate: async () => out });

const twinA = makeTwin("Lena", ["ambitious", "sharp-tongued"], ["become village leader"]);
const twinB = makeTwin("Murat", ["laid-back", "loyal"], ["find true friendship"]);

const validResponse = JSON.stringify({
  lines: [
    { speaker: "Lena", text: "You really think you can compete with me?" },
    { speaker: "Murat", text: "I'm not competing. I'm just being myself." },
  ],
  deltaAtoB: 3,
  deltaBtoA: -2,
  moment: null,
});

describe("buildConversePrompt", () => {
  it("contains both twin names", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 10, scoreBtoA: -5 });
    expect(p).toContain("Lena");
    expect(p).toContain("Murat");
  });

  it("contains relationship labels derived from scores", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 10, scoreBtoA: -30 });
    expect(p).toContain("acquaintance"); // 10 -> acquaintance
    expect(p).toContain("rival");        // -30 -> rival
  });

  it("says where they are, so the talk doesn't name another place", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0, zone: "funfair" });
    expect(p).toContain(`Lena and Murat are both at ${ZONE_DISPLAY.funfair} right now`);
    expect(p).toMatch(/never speak as if they were at another place/);
    expect(p).not.toContain(ZONE_DISPLAY.garden);
  });

  it("instructs the model to respond with strict JSON", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0 });
    expect(p.toLowerCase()).toContain("strict json");
  });

  it("includes traits and goals for both twins", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0 });
    expect(p).toContain("ambitious");
    expect(p).toContain("laid-back");
    expect(p).toContain("become village leader");
    expect(p).toContain("find true friendship");
  });
});

describe("parseConversation", () => {
  it("parses a clean JSON response", () => {
    const result = parseConversation(validResponse, "Lena", "Murat");
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toEqual({ speaker: "Lena", text: "You really think you can compete with me?" });
    expect(result.lines[1]).toEqual({ speaker: "Murat", text: "I'm not competing. I'm just being myself." });
    expect(result.deltaAtoB).toBe(3);
    expect(result.deltaBtoA).toBe(-2);
    expect(result.moment).toBeNull();
  });

  it("tolerates prose wrapped around the JSON block", () => {
    const wrapped = `Here is the conversation!\n${validResponse}\nHope that helps.`;
    const result = parseConversation(wrapped, "Lena", "Murat");
    expect(result.lines).toHaveLength(2);
    expect(result.deltaAtoB).toBe(3);
  });

  it("clamps deltaAtoB that exceeds +20 down to 20", () => {
    const raw = JSON.stringify({
      lines: [{ speaker: "Lena", text: "hi" }, { speaker: "Murat", text: "hey" }],
      deltaAtoB: 50,
      deltaBtoA: 5,
      moment: null,
    });
    const result = parseConversation(raw, "Lena", "Murat");
    expect(result.deltaAtoB).toBe(20);
  });

  it("clamps deltaBtoA below -20 to -20", () => {
    const raw = JSON.stringify({
      lines: [{ speaker: "Lena", text: "hi" }, { speaker: "Murat", text: "hey" }],
      deltaAtoB: 0,
      deltaBtoA: -99,
      moment: null,
    });
    const result = parseConversation(raw, "Lena", "Murat");
    expect(result.deltaBtoA).toBe(-20);
  });

  it("preserves a non-null moment string", () => {
    const raw = JSON.stringify({
      lines: [{ speaker: "Lena", text: "I'll never forgive you!" }, { speaker: "Murat", text: "Fine." }],
      deltaAtoB: -10,
      deltaBtoA: -8,
      moment: "Lena and Murat have become rivals.",
    });
    const result = parseConversation(raw, "Lena", "Murat");
    expect(result.moment).toBe("Lena and Murat have become rivals.");
  });

  it("coerces missing moment field to null", () => {
    const raw = JSON.stringify({
      lines: [{ speaker: "Lena", text: "hi" }, { speaker: "Murat", text: "hey" }],
      deltaAtoB: 1,
      deltaBtoA: 1,
    });
    const result = parseConversation(raw, "Lena", "Murat");
    expect(result.moment).toBeNull();
  });

  it("throws when an invalid speaker name is in lines", () => {
    const raw = JSON.stringify({
      lines: [{ speaker: "Unknown", text: "hi" }, { speaker: "Murat", text: "hey" }],
      deltaAtoB: 1,
      deltaBtoA: 1,
      moment: null,
    });
    expect(() => parseConversation(raw, "Lena", "Murat")).toThrow();
  });

  it("throws when lines array is empty", () => {
    const raw = JSON.stringify({
      lines: [],
      deltaAtoB: 1,
      deltaBtoA: 1,
      moment: null,
    });
    expect(() => parseConversation(raw, "Lena", "Murat")).toThrow();
  });

  it("throws when no JSON is present in the response", () => {
    expect(() => parseConversation("No JSON here at all.", "Lena", "Murat")).toThrow();
  });
});

describe("converse", () => {
  it("calls the llm and returns a parsed ConversationResult", async () => {
    const result = await converse(
      { a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0 },
      fakeLlm(validResponse)
    );
    expect(result.lines).toHaveLength(2);
    expect(result.deltaAtoB).toBe(3);
    expect(result.deltaBtoA).toBe(-2);
    expect(result.moment).toBeNull();
  });
});

describe("buildConversePrompt: passing on a message", () => {
  it("makes the first speaker deliver the owner's message", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0, message: "dinner is ready" });
    expect(p).toContain("dinner is ready");
    expect(p).toMatch(/Lena .*pass(es)? on|deliver|Lena says it/i);
  });
  it("the message is the first speaker's own news, never someone else's request", () => {
    const p = buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0, message: "dinner is ready" });
    expect(p).not.toMatch(/your owner|owner asked|owner wants|owner must|owner is in charge/i);
    expect(p).toMatch(/never mentions anyone asking/);
    expect(p).toContain(`Lena has something to tell ${twinB.name}: "dinner is ready". It is Lena's own news or wish`);
  });
  it("says nothing about a message when there is none", () => {
    expect(buildConversePrompt({ a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0 })).not.toMatch(/deliver|pass on/i);
  });
});

describe("agreeing to do something together", () => {
  const cafe = [{ zone: "maker_space" as const, name: "THE CAFÉ", free: 4, actions: [{ id: "eat", label: "eat something", stamina: 5, refill: false, tiring: false }] }];
  const pair = { a: twinA, b: twinB, scoreAtoB: 0, scoreBtoA: 0 };
  const said = (over: object) => JSON.stringify({ ...JSON.parse(validResponse), ...over });

  it("asks for a clear yes and lists the places they can go to", () => {
    const p = buildConversePrompt({ ...pair, places: cafe });
    expect(p).toContain("- maker_space (THE CAFÉ): eat");
    expect(p).toMatch(/both have clearly said yes/);
  });
  it("when they can't leave, the AI is told that nobody agrees to go", () => {
    expect(buildConversePrompt({ ...pair, places: [] })).toContain("can't go off together right now");
  });
  it("tells the AI who is tired", () => {
    expect(buildConversePrompt({ ...pair, b: { ...twinB, stamina: 5 }, places: cafe })).toMatch(/Murat is tired/);
    expect(buildConversePrompt({ ...pair, places: cafe })).not.toMatch(/is tired/);
  });
  it("a plan counts only with agreed: true, and only at a place it was offered", () => {
    const plan = [{ zone: "maker_space", action: "eat" }];
    expect(parseConversation(said({ agreed: true, plan }), "Lena", "Murat", cafe).plan).toMatchObject([{ zone: "maker_space", action: "eat" }]);
    expect(parseConversation(said({ agreed: "maybe", plan }), "Lena", "Murat", cafe).plan).toBeNull();
    expect(parseConversation(said({ plan }), "Lena", "Murat", cafe).plan).toBeNull();
    expect(parseConversation(said({ agreed: true, plan: [{ zone: "gym", action: "work_out" }] }), "Lena", "Murat", cafe).plan).toBeNull();
    expect(parseConversation(said({ agreed: true, plan }), "Lena", "Murat").plan).toBeNull();
  });
});
