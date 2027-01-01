import type { LlmClient, Twin } from "@aivillage/shared";
import { isTired, type ConversationResult } from "@aivillage/shared";
import type { NextStep, PlaceOption } from "../agent/nextStepPlanner.js";
import { staminaOf } from "./activity.js";
import { parsePlan, planPlaceLines } from "./together.js";
import { bothAtLine } from "./whereabouts.js";
import { timeLine } from "./villageTime.js";
import { otherFamilyLines, relationLines, type Family } from "../agent/family.js";

export interface ConversePair {
  a: Twin;
  b: Twin;
  scoreAtoB: number; // current feelings A -> B
  scoreBtoA: number; // current feelings B -> A
  /** the place they are talking at */
  zone?: string;
  /** something A wants to tell B, as A's own news or wish ("dinner is ready") */
  message?: string | null;
  /** where they can go together if they agree to (places with room for both); empty = they can't leave */
  places?: PlaceOption[];
  /** who is family in the village */
  family?: Family;
  /** when they talk (default: now) */
  now?: Date;
}

/** A talk, and what both agreed to go and do together now (null = nothing). */
export type PlainTalk = ConversationResult & { plan: NextStep[] | null };

const MAX_PLAN_STEPS = 2;

export function buildConversePrompt(p: ConversePair): string {
  const { a, b, scoreAtoB, scoreBtoA } = p;
  const message = p.message?.trim();
  const places = p.places ?? [];
  return [
    `You are writing a short in-character social exchange between two village residents.`,
    ``,
    `${a.name}: traits [${a.traits.join(", ") || "none"}], goals [${a.goals.join(", ") || "none"}].`,
    `${b.name}: traits [${b.traits.join(", ") || "none"}], goals [${b.goals.join(", ") || "none"}].`,
    ``,
    ...relationLines("Current relationship", a, b, scoreAtoB, scoreBtoA, p.family),
    ...otherFamilyLines([a, b], p.family, [a, b]),
    timeLine(p.now),
    ...(p.zone ? [bothAtLine(a.name, b.name, p.zone)] : []),
    ...[a, b].filter((t) => isTired(staminaOf(t))).map((t) => `${t.name} is tired and can't do anything tiring now.`),
    ...(places.length === 0 ? [`They can't go off together right now, so neither of them agrees to that.`] : []),
    ``,
    ...(message
      ? [`${a.name} has something to tell ${b.name}: "${message}". It is ${a.name}'s own news or wish: ${a.name} says it in the first line, in their own words, and never mentions anyone asking them to. ${b.name} reacts to it.`, ``]
      : []),
    `Write a SHORT exchange of 2-4 lines, alternating between the two speakers. Then decide:`,
    `- deltaAtoB: integer in [-20,20] — how much ${a.name}'s feelings toward ${b.name} shift (most chats ±1..6; big only for conflict/bonding).`,
    `- deltaBtoA: integer in [-20,20] — how much ${b.name}'s feelings toward ${a.name} shift.`,
    `- moment: a one-line drama summary if something notable happened (new friendship, confrontation, confession, betrayal), otherwise null.`,
    `- summary: one third-person sentence both will remember: what it was about and how it ended (any yes, no or promise).`,
    `- agreed: true only when, by the last line, both have clearly said yes to going and doing something together right now. A question left open, a maybe, a no, "later" or "tomorrow", or one of them doing or fetching something alone is false.`,
    `- plan: when agreed, what they go and do together, 1-${MAX_PLAN_STEPS} steps [{"zone","action","dish"}] ("dish" only for cook); otherwise null.`,
    ...(places.length > 0
      ? [
          message
            ? `Whether they go anywhere depends on what ${a.name} has to tell and on ${b.name}'s answer: when it isn't about eating, going or doing something, nobody suggests going anywhere.`
            : `This is a chat where they stand, about their lives, goals and each other: don't let it end in an invitation to go somewhere (no "let's get coffee").`,
          `Twins that agree to go really go, so if it comes to that, it is one of these places:`,
          ...planPlaceLines(places)
        ]
      : []),
    ``,
    `Respond ONLY with strict JSON: {"lines":[{"speaker":"<name>","text":"..."}],"deltaAtoB":n,"deltaBtoA":n,"moment":"..."|null,"summary":"...","agreed":bool,"plan":[{"zone":"...","action":"...","dish":"..."}]|null}.`,
  ].join("\n");
}

function clampDelta(n: unknown): number {
  const v = typeof n === "number" ? Math.round(n) : 0;
  return Math.max(-20, Math.min(20, v));
}

export function parseConversation(raw: string, aName: string, bName: string, places: PlaceOption[] = []): PlainTalk {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("no JSON object found in LLM response");
  const obj = JSON.parse(match[0]) as {
    lines?: unknown;
    deltaAtoB?: unknown;
    deltaBtoA?: unknown;
    moment?: unknown;
    summary?: unknown;
    agreed?: unknown;
    plan?: unknown;
  };

  if (!Array.isArray(obj.lines) || obj.lines.length === 0) {
    throw new Error("conversation lines must be a non-empty array");
  }

  const validSpeakers = new Set([aName, bName]);
  for (const line of obj.lines) {
    if (typeof line !== "object" || line === null || !("speaker" in line)) {
      throw new Error("each line must be an object with speaker and text");
    }
    const l = line as { speaker?: unknown; text?: unknown };
    if (typeof l.speaker !== "string" || !validSpeakers.has(l.speaker)) {
      throw new Error(`invalid speaker: ${String(l.speaker)}; expected one of ${aName}, ${bName}`);
    }
  }

  const lines = (obj.lines as Array<{ speaker: string; text: unknown }>).map(l => ({
    speaker: l.speaker,
    text: String(l.text ?? ""),
  }));

  const deltaAtoB = clampDelta(obj.deltaAtoB);
  const deltaBtoA = clampDelta(obj.deltaBtoA);
  const moment = typeof obj.moment === "string" && obj.moment.length > 0 ? obj.moment : null;

  const summary = typeof obj.summary === "string" && obj.summary.trim() ? obj.summary.trim() : null;

  const plan = obj.agreed === true ? parsePlan(obj.plan, places, MAX_PLAN_STEPS) : null;

  return { lines, deltaAtoB, deltaBtoA, moment, plan, ...(summary ? { summary } : {}) };
}

export async function converse(p: ConversePair, llm: LlmClient): Promise<PlainTalk> {
  const raw = await llm.generate(buildConversePrompt(p));
  return parseConversation(raw, p.a.name, p.b.name, p.places);
}
