import type { Chattiness } from "./types.js";

// --- How often the village asks the player's AI, and roughly what that costs ---

/**
 * "My twin first": the player's own twin keeps its full AI; the other twins plan
 * their day with rules and get AI "moments" now and then. Chattiness sets how
 * often a moment happens (a random wait inside the range), for the others and
 * for the player's twin alike.
 */
export const MOMENT_PACE: Record<Chattiness, { minMs: number; maxMs: number }> = {
  calm: { minMs: 120_000, maxMs: 300_000 },
  normal: { minMs: 60_000, maxMs: 180_000 },
  busy: { minMs: 30_000, maxMs: 120_000 }
};

/** What a moment among the other twins is. */
export type MomentKind = "conversation" | "persuasion" | "invitation" | "bigmove";
export const MOMENT_MIX: readonly (readonly [MomentKind, number])[] = [
  ["conversation", 0.4],
  ["persuasion", 0.3],
  ["invitation", 0.2],
  ["bigmove", 0.1]
];

/** What the player's twin starts by itself. */
export type MainMomentKind = "talk" | "persuade" | "beat";
export const MAIN_MIX: readonly (readonly [MainMomentKind, number])[] = [
  ["talk", 0.5],
  ["persuade", 0.35],
  ["beat", 0.15]
];

/** Average AI calls per moment of each kind (a persuasion is a few small calls). */
const CALLS_PER_MOMENT: Record<MomentKind | MainMomentKind, number> = {
  conversation: 1, persuasion: 2.5, invitation: 1, bigmove: 1.5,
  talk: 1, persuade: 2.5, beat: 1.5
};

/** Pick one entry of a weighted mix (weights add up to 1). */
export function pickWeighted<K>(mix: readonly (readonly [K, number])[], random: () => number): K {
  let r = random();
  for (const [k, w] of mix) {
    if (r < w) return k;
    r -= w;
  }
  return mix[mix.length - 1][0];
}

/** How long until the next moment: a random wait inside the chattiness range. */
export function momentDelayMs(chattiness: Chattiness, random: () => number): number {
  const { minMs, maxMs } = MOMENT_PACE[chattiness];
  return Math.round(minMs + random() * (maxMs - minMs));
}

/** Planning AI calls allowed per minute (the player's twin asks when its to-do list runs out). */
export const NEXT_STEP_CAP: Record<Chattiness, number> = { calm: 3, normal: 6, busy: 10 };
/** One planning call writes a to-do list of this many activities ("to-do list" mode). */
export const PLAN_STEPS = 3;
/** A twin finishes about this many activities per hour (≈ 2 min activity + walking). */
const ACTIVITIES_PER_TWIN_HOUR = 24;

/** Rough size of one village AI call. */
const TOKENS_IN = 2000;
const TOKENS_OUT = 200;

/** A model's list price, in dollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
}

const avgCalls = (mix: readonly (readonly [MomentKind | MainMomentKind, number])[]) =>
  mix.reduce((sum, [k, w]) => sum + w * CALLS_PER_MOMENT[k], 0);

/**
 * AI calls per hour while the village is open (chat with your twin not included):
 * the others' moments + your twin's own moments + your twin's to-do lists.
 * Moments keep real time at every village speed; a faster twin only finishes its to-do lists sooner.
 */
export function callsPerHour(chattiness: Chattiness, speed = 1): number {
  const { minMs, maxMs } = MOMENT_PACE[chattiness];
  const momentsPerHour = 3_600_000 / ((minMs + maxMs) / 2);
  const mainPlans = (ACTIVITIES_PER_TWIN_HOUR * speed) / PLAN_STEPS;
  return Math.round(momentsPerHour * (avgCalls(MOMENT_MIX) + avgCalls(MAIN_MIX)) + mainPlans);
}

/** Estimated dollars per hour while the village is open. */
export function hourlyCost(chattiness: Chattiness, price: ModelPrice): number {
  const perCall = (TOKENS_IN * price.input + TOKENS_OUT * price.output) / 1_000_000;
  return callsPerHour(chattiness) * perCall;
}

export function formatHourlyCost(dollars: number): string {
  if (dollars < 0.005) return "< $0.01 / hour";
  return `≈ $${dollars.toFixed(2)} / hour`;
}
