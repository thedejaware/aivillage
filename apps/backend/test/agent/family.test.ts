import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { REAL_TIME, DAY_CYCLE_SECONDS, type FamilyLink, type Twin } from "@aivillage/shared";
import { familyOf, feelingWords } from "../../src/agent/family.js";
import { buildConversePrompt } from "../../src/sim/conversation.js";
import { buildPersuasionPrompt } from "../../src/sim/persuasion.js";
import { buildDecisionPrompt } from "../../src/sim/invitations.js";
import { buildNextStepPrompt, nextStepContext, placeOptions } from "../../src/agent/nextStepPlanner.js";
import { buildPrompt } from "../../src/agent/planner.js";
import { buildChatPrompt, buildChatToolPrompt } from "../../src/chat/twinChat.js";
import { storyOr } from "../../src/sim/story.js";
import { setClock, timeLine } from "../../src/sim/villageTime.js";

const twin = (id: string, name: string): Twin => ({
  id, ownerUserId: null, name, traits: [], goals: [], avatarSpriteUrl: null,
  skills: { building: 0, coding: 0, art: 0, social: 0 }, reputation: 0, locationZone: "plaza",
  energy: 5, energyUpdatedAt: new Date(0).toISOString(), isNpc: true, stamina: 90
});
const deniz = twin("d", "Deniz"), nermin = twin("n", "Nermin"), emre = twin("e", "Emre"), ravi = twin("r", "Ravi");
const all = [deniz, nermin, emre, ravi];
const links: FamilyLink[] = [
  { aId: "n", bId: "d", aRole: "mother", bRole: "son" },
  { aId: "d", bId: "e", aRole: "brother", bRole: "brother" }
];
const family = familyOf(links, all);
/** a real moment when the village clock shows hh:mm */
const at = (hh: number, mm = 0) => new Date(DAY_CYCLE_SECONDS * 1000 * (1_000_000 + (hh * 60 + mm + 0.5) / 1440));

beforeEach(() => setClock(REAL_TIME));
afterEach(() => setClock(REAL_TIME));

describe("family in what the AI is told", () => {
  const pair = { a: deniz, b: nermin, scoreAtoB: 8, scoreBtoA: 30, family };

  it("a talk between mother and son says so from both sides, with the feelings beside it", () => {
    const p = buildConversePrompt(pair);
    expect(p).toContain("Nermin is Deniz's mother, and Deniz is Nermin's son.");
    expect(p).toContain("Nermin feels warm toward Deniz (score 30)");
    expect(p).not.toMatch(/as an? (friend|acquaintance|close friend|rival|nemesis)/);
  });
  it("is the same link whoever starts the talk", () => {
    const p = buildConversePrompt({ a: nermin, b: deniz, scoreAtoB: 30, scoreBtoA: 8, family });
    expect(p).toContain("Nermin is Deniz's mother, and Deniz is Nermin's son.");
  });
  it("tells about relatives who aren't in the talk", () => {
    expect(buildConversePrompt(pair)).toContain("Deniz is Emre's brother, and Emre is Deniz's brother.");
  });
  it("twins without a link keep their label", () => {
    const p = buildConversePrompt({ a: deniz, b: ravi, scoreAtoB: 30, scoreBtoA: 0, family });
    expect(p).toContain("Deniz sees Ravi as a friend (score 30). Ravi sees Deniz as an acquaintance (score 0).");
  });
  it("a persuasion knows it, for everyone who comes along too", () => {
    const p = buildPersuasionPrompt({
      a: deniz, b: nermin, group: [emre], goal: "go to the cinema", context: null, transcript: [], whispers: [], answerWords: null,
      forced: null, final: false, scoreAtoB: 8, scoreBtoA: 30, staminaB: 80, doingB: null, ownLifeA: [], ownLifeB: [], family
    });
    expect(p).toContain("Nermin is Deniz's mother, and Deniz is Nermin's son.");
    expect(p).toContain("Deniz is Emre's brother");
    expect(p).not.toMatch(/as an? (friend|acquaintance)/);
  });
  it("an invitation from a brother is not one from an acquaintance", () => {
    const inv = { id: "1", kind: "invite" as const, fromTwinIds: ["e"], fromNames: ["Emre"], text: "", zone: "cinema", action: "watch_movie", createdAt: "", decideAt: "", decided: null };
    const p = buildDecisionPrompt(deniz, inv, [{ id: "e", name: "Emre", score: 0 }], 80, "free", family);
    expect(p).toMatch(/- Emre: your brother/);
    expect(p).not.toContain("acquaintance");
  });
  it("plans and beats list relatives first, even with no feeling yet", () => {
    const ctx = nextStepContext(deniz, all, new Date(), [{ fromTwinId: "d", toTwinId: "r", score: 90, updatedAt: "" }], [], family);
    expect(ctx.relationships.map((r) => r.name)).toEqual(["Nermin", "Emre", "Ravi"]);
    expect(buildNextStepPrompt(deniz, ctx)).toMatch(/- Nermin: your mother/);
    expect(buildPrompt(deniz, { nearbyTwinNames: [], recentMemories: [], relationships: ctx.relationships })).toMatch(/- Emre: your brother/);
  });
  it("the chat lists them as family", () => {
    const ctx = { history: [], villageMemories: [], ownerFacts: [], myZone: "plaza", villagers: [{ name: "Nermin", zone: "home", feeling: feelingWords(family, "d", "n", 8) }] };
    for (const p of [buildChatPrompt(deniz, ctx, "hi"), buildChatToolPrompt(deniz, ctx, "hi")]) expect(p).toMatch(/Nermin is at THE HOUSE \(your mother/);
  });
});

describe("the time of day in what the AI is told", () => {
  it("says night and dark after midnight, as the sky on screen", () => {
    expect(timeLine(at(0, 40))).toMatch(/It is 00:40.*night.*dark/);
    expect(timeLine(at(0, 40))).toMatch(/lit by the moon/);
  });
  it("says daylight at noon, and that the light is about to change", () => {
    expect(timeLine(at(12))).toMatch(/It is 12:00.*daylight/);
    expect(timeLine(at(19, 15))).toMatch(/dark very soon/);
    expect(timeLine(at(12))).not.toMatch(/soon/);
  });
  it("follows the faster village clock", () => {
    const t = at(12);
    setClock({ speed: 1.5, realAt: t.getTime(), villageAt: t.getTime() });
    // 400 real seconds = 12 village hours at 1.5x
    expect(timeLine(new Date(t.getTime() + 400_000))).toMatch(/It is 00:00/);
  });
  it("is in every prompt that makes twins speak, decide or plan", () => {
    const now = at(0, 40);
    const ctx = { history: [], villageMemories: [], ownerFacts: [], myZone: "plaza", villagers: [] };
    const inv = { id: "1", kind: "invite" as const, fromTwinIds: ["e"], fromNames: ["Emre"], text: "", zone: "cinema", action: "watch_movie", createdAt: "", decideAt: "", decided: null };
    const prompts = {
      talk: buildConversePrompt({ a: deniz, b: nermin, scoreAtoB: 0, scoreBtoA: 0, now }),
      persuasion: buildPersuasionPrompt({
        a: deniz, b: nermin, group: [], goal: null, context: null, transcript: [], whispers: [], answerWords: null,
        forced: null, final: false, scoreAtoB: 0, scoreBtoA: 0, staminaB: 80, doingB: null, ownLifeA: [], ownLifeB: [], now
      }),
      invitation: buildDecisionPrompt(deniz, inv, [], 80, "free", undefined, now),
      plan: buildNextStepPrompt(deniz, nextStepContext(deniz, all, now, [], [])),
      beat: buildPrompt(deniz, { nearbyTwinNames: [], recentMemories: [], now }),
      chat: buildChatPrompt(deniz, { ...ctx, now }, "hi"),
      chatTools: buildChatToolPrompt(deniz, { ...ctx, now }, "hi")
    };
    for (const [name, p] of Object.entries(prompts)) expect(p, name).toContain("It is 00:40 in the village");
  });
  it("nobody plans to sunbathe in the dark", () => {
    const pool = (d: Date) => placeOptions([], "", d).find((p) => p.zone === "pool")!.actions.map((a) => a.id);
    expect(pool(at(12))).toContain("sunbathe");
    expect(pool(at(1))).toEqual(["swim"]);
  });
  it("a story written ahead can't tell the light: it happens later", () => {
    const plain = "Deniz went to the pool to swim.";
    expect(storyOr(plain, "Deniz swam lengths under the warm afternoon sun.", [], null)).toBe(plain);
    expect(storyOr(plain, "Deniz swam under the soft glow of the lamps.", [], null)).toBe(plain);
    expect(storyOr(plain, "Deniz swam ten fast lengths.", [], null)).toBe("Deniz swam ten fast lengths.");
  });
});
