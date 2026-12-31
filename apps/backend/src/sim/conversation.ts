import type { LlmClient, Twin } from "@aivillage/shared";
import { labelFor, type ConversationResult } from "@aivillage/shared";
import { bothAtLine } from "./whereabouts.js";

export interface ConversePair {
  a: Twin;
  b: Twin;
  scoreAtoB: number; // current feelings A -> B
  scoreBtoA: number; // current feelings B -> A
  /** the place they are talking at */
  zone?: string;
  /** something A wants to tell B, as A's own news or wish ("dinner is ready") */
  message?: string | null;
}

export function buildConversePrompt(p: ConversePair): string {
  const { a, b, scoreAtoB, scoreBtoA } = p;
  const message = p.message?.trim();
  const labelAtoB = labelFor(scoreAtoB);
  const labelBtoA = labelFor(scoreBtoA);
  return [
    `You are writing a short in-character social exchange between two village residents.`,
    ``,
    `${a.name}: traits [${a.traits.join(", ") || "none"}], goals [${a.goals.join(", ") || "none"}].`,
    `${b.name}: traits [${b.traits.join(", ") || "none"}], goals [${b.goals.join(", ") || "none"}].`,
    ``,
    `Current relationship: ${a.name} sees ${b.name} as a ${labelAtoB} (score ${scoreAtoB}). ${b.name} sees ${a.name} as a ${labelBtoA} (score ${scoreBtoA}).`,
    ...(p.zone ? [bothAtLine(a.name, b.name, p.zone)] : []),
    ``,
    ...(message
      ? [`${a.name} has something to tell ${b.name}: "${message}". It is ${a.name}'s own news or wish: ${a.name} says it in the first line, in their own words, and never mentions anyone asking them to. ${b.name} reacts to it.`, ``]
      : []),
    `Write a SHORT exchange of 2-4 lines, alternating between the two speakers. Then decide:`,
    `- deltaAtoB: integer in [-20,20] — how much ${a.name}'s feelings toward ${b.name} shift (most chats ±1..6; big only for conflict/bonding).`,
    `- deltaBtoA: integer in [-20,20] — how much ${b.name}'s feelings toward ${a.name} shift.`,
    `- moment: a one-line drama summary if something notable happened (new friendship, confrontation, confession, betrayal), otherwise null.`,
    `- summary: one third-person sentence both will remember: what it was about and how it ended (any yes, no or promise).`,
    ``,
    `Respond ONLY with strict JSON: {"lines":[{"speaker":"<name>","text":"..."}],"deltaAtoB":n,"deltaBtoA":n,"moment":"..."|null,"summary":"..."}.`,
  ].join("\n");
}

function clampDelta(n: unknown): number {
  const v = typeof n === "number" ? Math.round(n) : 0;
  return Math.max(-20, Math.min(20, v));
}

export function parseConversation(raw: string, aName: string, bName: string): ConversationResult {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("no JSON object found in LLM response");
  const obj = JSON.parse(match[0]) as {
    lines?: unknown;
    deltaAtoB?: unknown;
    deltaBtoA?: unknown;
    moment?: unknown;
    summary?: unknown;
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

  return { lines, deltaAtoB, deltaBtoA, moment, ...(summary ? { summary } : {}) };
}

export async function converse(p: ConversePair, llm: LlmClient): Promise<ConversationResult> {
  const raw = await llm.generate(buildConversePrompt(p));
  return parseConversation(raw, p.a.name, p.b.name);
}
