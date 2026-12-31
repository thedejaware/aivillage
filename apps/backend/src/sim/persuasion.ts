import { randomUUID } from "node:crypto";
import {
  INVITE_ANSWER_MS, PERSUASION_MAX_CALLS, PERSUASION_MAX_MS, TIRED_BELOW,
  actHoldMs, captionMs, findAction, isMainTwin, isOrderActive, isTired, labelFor, outcomeLine, placeOf, resolveAction,
  type LlmClient, type OwnerOrder, type PersuasionOutcome, type TalkLinesEvent, type TalkStateEvent, type Twin, type TwinCommand
} from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { DrizzleConversationRepository, twinRefs } from "../db/conversationRepository.js";
import { placeOptions, type NextStep, type PlaceOption } from "../agent/nextStepPlanner.js";
import { ownLifeLines } from "../agent/identity.js";
import { OWNER_FACT_KIND } from "../chat/twinChat.js";
import { applyCommand, normalizeZone } from "../chat/commands.js";
import { dishNamed, isTiring, orderEnergy, orderOver, settled, staminaOf, withDish } from "./activity.js";
import { setQueuedSteps } from "./stepQueue.js";
import { bothAtLine, placeNow } from "./whereabouts.js";
import type { TalkControl, TalkRegistry } from "./talkRegistry.js";

/**
 * A live persuasion: A tries to convince B, written by the AI in small pieces
 * (2–4 lines per call) and played on the caption bar at reading speed. It ends
 * with yes / no / yes-with-a-condition / "maybe later". A new order, a closed
 * tab or a broken answer ends it at once as "later" — never with an extra call.
 */

/** One AI answer: the next lines, and the outcome once there is one. */
export interface PersuasionChunk {
  lines: { speaker: string; text: string }[];
  done: boolean;
  outcome: PersuasionOutcome | null;
  condition: string | null;
  /** what A is trying (the AI picks it when no goal was given) */
  goal: string | null;
  /** an activity goal: what they do together on yes */
  plan: NextStep[] | null;
  /** a feelings goal: how B's feeling toward someone changes on yes */
  feeling: { toward: string; delta: number } | null;
  deltaAtoB: number;
  deltaBtoA: number;
  summary: string | null;
}

export interface PersuasionPromptInput {
  a: Twin;
  b: Twin;
  /** the place they are talking at */
  zone?: string;
  /** others coming along with A (an invitation group) */
  group: Twin[];
  goal: string | null;
  context: string | null;
  transcript: { speaker: string; text: string }[];
  whispers: { name: string; text: string }[];
  /** the player's own words, as B's answer */
  answerWords: string | null;
  forced: "yes" | "no" | null;
  /** the player answers for B with the card and hasn't yet: B may not decide */
  awaitingAnswer?: boolean;
  final: boolean;
  scoreAtoB: number;
  scoreBtoA: number;
  staminaB: number;
  doingB: string | null;
  ownLifeA: string[];
  ownLifeB: string[];
  /** places with room for everyone (for the plan) */
  places?: PlaceOption[];
}

const OUTCOMES: PersuasionOutcome[] = ["yes", "no", "condition", "later"];
const MAX_PLAN_STEPS = 3;
const LINE_MAX = 300;

const who = (t: Twin) => `${t.name}: traits [${t.traits.join(", ") || "none"}], goals [${t.goals.join(", ") || "none"}].`;

export function buildPersuasionPrompt(s: PersuasionPromptInput): string {
  const A = s.a.name;
  const B = s.b.name;
  const names = [A, B, ...s.group.map((g) => g.name)];
  const places = s.places ?? [];
  return [
    `You are writing the next lines of a live talk in a small village. ${A} is trying to convince ${B}.`,
    ``,
    who(s.a),
    who(s.b),
    ...s.group.map(who),
    ``,
    `Feelings: ${A} sees ${B} as a ${labelFor(s.scoreAtoB)} (score ${s.scoreAtoB}). ${B} sees ${A} as a ${labelFor(s.scoreBtoA)} (score ${s.scoreBtoA}).`,
    `${B}'s energy: ${s.staminaB}/100${isTired(s.staminaB) ? " (tired)" : ""}. ${B} is doing now: ${s.doingB ?? "nothing special"}.`,
    ...(s.zone ? [bothAtLine(A, B, s.zone)] : []),
    `Coming along with ${A}: ${s.group.length > 0 ? s.group.map((g) => g.name).join(", ") : "nobody else"}.`,
    ...(s.context ? [`What led to this: ${s.context}`] : []),
    ...(s.ownLifeA.length > 0 ? [``, `For ${A}:`, ...s.ownLifeA] : []),
    ...(s.ownLifeB.length > 0 ? [``, `For ${B}:`, ...s.ownLifeB] : []),
    ``,
    s.goal
      ? `${A} wants to convince ${B}: "${s.goal}". It is ${A}'s own wish; ${A} never mentions anyone asking them to.`
      : `${A} wants to convince ${B} of something that fits ${A}'s goals and feelings (an activity at a place, or about feelings toward someone); say it in ${A}'s first line and put it in "goal".`,
    ``,
    ...(s.transcript.length > 0
      ? [`The talk so far:`, ...s.transcript.map((l) => `${l.speaker}: ${l.text}`)]
      : [`This is the start of the talk.`]),
    ``,
    `Write the next 2-4 lines. Only ${names.join(", ")} speak.`,
    `${B} answers from who ${B} is: personality, feelings toward ${A}, energy, what ${B} is doing now, what is offered, and who else comes. ${B} may say yes, say no, ask questions ("Which movie? Who else is coming?"), agree with a condition ("after I finish my pasta") or say "maybe later". ${B} doesn't give in too easily.`,
    `Below ${TIRED_BELOW} energy ${B} is tired: a tired ${B} can't accept anything tiring now (${B} may offer "after I rest").`,
    `Keep it kind and village-like: no violence, nothing sexual.`,
    ...s.whispers.map((w) => `${w.name} quietly decided: ${w.text} — use it in ${w.name}'s next line, as their own idea.`),
    ...(s.answerWords ? [`${B} answers with this, in ${B}'s own words: "${s.answerWords}"`] : []),
    ...(s.awaitingAnswer && !s.forced
      ? [`${B} has not answered yet: ${B} may only ask questions or think aloud. Set "done": false and "outcome": null.`]
      : []),
    ...(s.forced
      ? [`The talk ends now: ${B} says ${s.forced}. Set "done": true and "outcome": "${s.forced}".`]
      : s.final
        ? [`This is the last part: the talk must end now with an outcome (yes, no, condition or later).`]
        : []),
    ``,
    `Outcome: "yes" = ${B} agrees now; "condition" = yes, but after something (put it in "condition", e.g. "after I finish my pasta"); "no"; "later" = maybe later. While the talk goes on: "done": false and "outcome": null.`,
    `"plan": for an activity, up to ${MAX_PLAN_STEPS} steps they do together on yes [{"zone","action","dish"}] ("dish" only for cook), from these places:`,
    ...(places.length > 0
      ? places.map((p) => `- ${p.zone} (${p.name}): ${p.actions.map((a) => a.id).join(", ")}`)
      : [`- (no place has room right now: use null)`]),
    `Otherwise "plan": null.`,
    `"feeling": for a goal about feelings ("forgive Ravi"): {"toward":"<name>","delta":n} — how ${B}'s feeling toward that person changes on yes, n in [-20,20]. Otherwise null.`,
    `"deltaAtoB" / "deltaBtoA": how feelings between ${A} and ${B} shift in these lines, integers in [-20,20] (usually -5..5).`,
    `"summary": when done, one line about what happened, for both to remember; otherwise null.`,
    ``,
    `Respond ONLY with strict JSON: {"lines":[{"speaker":"<name>","text":"..."}],"done":bool,"outcome":"yes|no|condition|later"|null,"condition":str|null,"goal":str|null,"plan":[{"zone":"...","action":"...","dish":"..."}]|null,"feeling":{"toward":"<name>","delta":n}|null,"deltaAtoB":n,"deltaBtoA":n,"summary":str|null}.`
  ].join("\n");
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const clamp20 = (v: unknown): number => Math.max(-20, Math.min(20, typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One plan step from the AI, or null when the place or action isn't one we have. */
function toStep(raw: unknown, places: PlaceOption[]): NextStep | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const zoneRaw = str(o.zone);
  const actionRaw = str(o.action);
  const actionId = actionRaw ? findAction(actionRaw)?.id ?? null : null;
  if (actionRaw && !actionId) return null;
  const place = zoneRaw
    ? places.find((p) => same(p.zone, zoneRaw) || same(p.name, zoneRaw))
    : places.find((p) => p.actions.some((a) => a.id === actionId));
  if (!place) return null;
  const action = actionId ? place.actions.find((a) => a.id === actionId)?.id : place.actions[0]?.id;
  if (!action) return null;
  const step: NextStep = { zone: place.zone, action, partner: null, narrative: "" };
  const dish = action === "cook" ? dishNamed(str(o.dish) ?? "") : null;
  return dish ? { ...step, dish } : step;
}

/** Read one AI answer. Throws when it has no line we can play. */
export function parsePersuasionChunk(raw: string, names: string[], places: PlaceOption[]): PersuasionChunk {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("no JSON object in the persuasion answer");
  const obj = JSON.parse(match[0]) as Record<string, unknown>;

  const lines = (Array.isArray(obj.lines) ? obj.lines : []).flatMap((l) => {
    if (!l || typeof l !== "object") return [];
    const speaker = str((l as Record<string, unknown>).speaker);
    const text = str((l as Record<string, unknown>).text);
    const name = speaker ? names.find((n) => same(n, speaker)) : undefined;
    return name && text ? [{ speaker: name, text: text.slice(0, LINE_MAX) }] : [];
  });
  if (lines.length === 0) throw new Error("persuasion answer has no valid line");

  const outcome = OUTCOMES.find((x) => x === obj.outcome) ?? null;
  const steps = Array.isArray(obj.plan)
    ? obj.plan.map((p) => toStep(p, places)).filter((x): x is NextStep => x !== null).slice(0, MAX_PLAN_STEPS)
    : [];
  const f = obj.feeling && typeof obj.feeling === "object" ? (obj.feeling as Record<string, unknown>) : null;
  const toward = f ? str(f.toward) : null;

  return {
    lines,
    done: obj.done === true || outcome !== null,
    outcome,
    condition: str(obj.condition),
    goal: str(obj.goal),
    plan: steps.length > 0 ? steps : null,
    feeling: toward ? { toward, delta: clamp20(f!.delta) } : null,
    deltaAtoB: clamp20(obj.deltaAtoB),
    deltaBtoA: clamp20(obj.deltaBtoA),
    summary: str(obj.summary)
  };
}

export interface PersuasionRequest {
  persuaderId: string;
  targetId: string;
  goal: string | null;
  groupIds: string[];
  context: string | null;
  ownerDecides: boolean;
}

export interface PersuasionDeps {
  db: DB;
  llm: LlmClient;
  registry: TalkRegistry;
  isWatched: () => boolean;
  emitLines: (e: TalkLinesEvent) => void;
  emitState: (e: TalkStateEvent) => void;
  emitWorld: () => Promise<unknown>;
  /** after the first chunk (Task 6: opens the "persuade" card) */
  onFirstChunk?: (c: TalkControl, goal: string | null) => void;
  now?: () => Date;
  wait?: (ms: number) => Promise<void>;
}

/** Everything a finished talk adds up to. */
export interface PersuasionTotals {
  /** where they talked */
  zone?: string;
  goal: string | null;
  lines: { speaker: string; text: string }[];
  outcome: PersuasionOutcome;
  condition: string | null;
  plan: NextStep[] | null;
  feeling: { toward: string; delta: number } | null;
  /** summed over the chunks, clamped ±20 */
  deltaAtoB: number;
  deltaBtoA: number;
  summary: string | null;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run one persuasion live. Null when one of the twins is missing or already in
 * a talk. Never throws: a failed AI call ends the talk as "later".
 */
export async function runPersuasion(
  req: PersuasionRequest, deps: PersuasionDeps
): Promise<{ outcome: PersuasionOutcome; lines: number; calls: number } | null> {
  const now = deps.now ?? (() => new Date());
  const wait = deps.wait ?? sleep;
  const db = deps.db;

  const all = await new DrizzleTwinRepository(db).listAll();
  const persuader = all.find((t) => t.id === req.persuaderId);
  const target = all.find((t) => t.id === req.targetId);
  if (!persuader || !target || persuader.id === target.id) {
    if (persuader) {
      await goAlone(db, persuader.id, now());
      await freeWalkers(db, [persuader], [target?.name ?? ""], now());
    }
    return null;
  }
  const group = req.groupIds.flatMap((id) => {
    const t = all.find((x) => x.id === id);
    return t && t.id !== persuader.id && t.id !== target.id ? [t] : [];
  });
  const members = [persuader, target, ...group];

  const c = deps.registry.open(members.map((m) => m.id), persuader.id, target.id, req.ownerDecides);
  if (!c) {
    await goAlone(db, persuader.id, now());
    await freeWalkers(db, [persuader], [target.name], now()); // the other one is busy talking: no talk now
    return null;
  }

  const start = now().getTime();
  const totals: PersuasionTotals = {
    zone: placeNow(target, now()), goal: req.goal, lines: [], outcome: "later", condition: null, plan: null, feeling: null,
    deltaAtoB: 0, deltaBtoA: 0, summary: null
  };
  const state = (ended: boolean, outcome: PersuasionOutcome | null): TalkStateEvent => ({
    talkId: c.id, twinIds: c.twinIds, persuaderName: persuader.name, targetName: target.name,
    goal: totals.goal, ended, outcome
  });
  let calls = 0;

  try {
    deps.emitState(state(false, null));
    const relRepo = new DrizzleRelationshipRepository(db);
    const memRepo = new DrizzleMemoryRepository(db);
    const facts = async (t: Twin) =>
      ownLifeLines((await memRepo.recent(t.id, 10)).filter((m) => m.kind === OWNER_FACT_KIND).map((m) => m.content).slice(0, 4));
    const t0 = now();
    const memberIds = new Set(members.map((m) => m.id));
    const places = placeOptions(all.filter((t) => !memberIds.has(t.id)), "", t0).filter((p) => p.free >= members.length);
    const fixed = {
      a: persuader, b: target, zone: totals.zone, group, context: req.context,
      scoreAtoB: (await relRepo.get(persuader.id, target.id))?.score ?? 0,
      scoreBtoA: (await relRepo.get(target.id, persuader.id))?.score ?? 0,
      staminaB: staminaOf(target, t0),
      doingB: isOrderActive(target.order, t0) ? target.order!.label : null,
      ownLifeA: isMainTwin(persuader) ? await facts(persuader) : [],
      ownLifeB: isMainTwin(target) ? await facts(target) : [],
      places
    };
    // whispers come from the player, so they belong to the player's twin
    const whisperer = isMainTwin(target) && !isMainTwin(persuader) ? target : persuader;
    const names = members.map((m) => m.name);
    const idByName = new Map(members.map((m) => [m.name, m.id] as const));

    /** my twin may decide now: the player answered (own words count), or the answer time ran out */
    let answered = false;

    while (calls < PERSUASION_MAX_CALLS) {
      if (c.stopped || !deps.isWatched()) break; // ends "later", no call
      const answer = c.answer;
      const forced = answer?.kind === "yes" || answer?.kind === "no" ? answer.kind : null;
      const answerWords = answer?.kind === "words" ? answer.text : null;
      if (answerWords) {
        c.answer = null; // said once; the talk goes on
        answered = true;
      }
      const final = calls === PERSUASION_MAX_CALLS - 1 || now().getTime() - start >= PERSUASION_MAX_MS - 30_000 || forced !== null;
      const awaitingAnswer = c.ownerDecides && !answered && !final;
      const whispers = c.whispers.splice(0).map((text) => ({ name: whisperer.name, text }));

      const raw = await deps.llm.generate(buildPersuasionPrompt({
        ...fixed, goal: totals.goal, transcript: [...totals.lines], whispers, answerWords, forced, final, awaitingAnswer
      }));
      calls++;
      // a new order came while the AI was writing: it wins, this part is dropped
      if (c.stopped) {
        totals.outcome = "later";
        break;
      }
      const chunk = parsePersuasionChunk(raw, names, places);

      totals.lines.push(...chunk.lines);
      totals.goal = totals.goal ?? chunk.goal;
      totals.deltaAtoB = clamp20(totals.deltaAtoB + chunk.deltaAtoB);
      totals.deltaBtoA = clamp20(totals.deltaBtoA + chunk.deltaBtoA);
      totals.plan = chunk.plan ?? totals.plan;
      totals.feeling = chunk.feeling ?? totals.feeling;
      totals.summary = chunk.summary ?? totals.summary;
      deps.emitLines({ talkId: c.id, lines: chunk.lines.map((l) => ({ twinId: idByName.get(l.speaker)!, name: l.speaker, text: l.text })) });
      if (calls === 1) deps.onFirstChunk?.(c, totals.goal);

      // a yes/no on the card that came while the AI was writing wins over what it wrote
      const late = !forced && (c.answer?.kind === "yes" || c.answer?.kind === "no") ? c.answer.kind : null;
      const newWords = c.answer?.kind === "words"; // typed meanwhile: they still get their turn
      if (late || (chunk.done && !awaitingAnswer && !newWords) || final) {
        totals.outcome = forced ?? late ?? chunk.outcome ?? "later";
        totals.condition = late ? null : chunk.condition;
        break;
      }

      // the lines are read at caption speed; on the player's turn the wait is also for the card
      const readMs = chunk.lines.reduce((sum, l) => sum + captionMs(l.text), 0);
      let waited = 0;
      if (c.ownerDecides && !answered && !c.answer) {
        const askedAt = now().getTime();
        for (let i = 0; i * 1000 < INVITE_ANSWER_MS; i++) {
          if (c.answer || c.stopped || !deps.isWatched() || now().getTime() - askedAt >= INVITE_ANSWER_MS) break;
          await wait(1000);
          waited += 1000;
        }
        answered = true;
      }
      // in short waits: a new order or a closed tab ends the talk now, not after the reading time
      while (waited < readMs && !c.stopped && deps.isWatched()) {
        const ms = Math.min(1000, readMs - waited);
        await wait(ms);
        waited += ms;
      }
    }
  } catch (e) {
    console.error("persuasion failed:", e);
    totals.outcome = "later";
  }

  try {
    if (!c.stopped && totals.outcome !== "yes" && totals.outcome !== "condition") await goAlone(db, persuader.id, now());
    if (totals.lines.length === 0) {
      await freeWalkers(db, members, members.map((m) => m.name), now(), start); // nothing was said: the walk over is over
    } else {
      const fresh = await new DrizzleTwinRepository(db).listAll();
      const pick = (t: Twin) => fresh.find((x) => x.id === t.id);
      const p = pick(persuader);
      const tg = pick(target);
      if (p && tg) {
        await applyPersuasionOutcome(db, totals, p, tg, group.flatMap((g) => pick(g) ?? []), now(), start);
        await deps.emitWorld();
      }
    }
  } catch (e) {
    console.error("applying the persuasion failed:", e);
  } finally {
    deps.emitState(state(true, totals.outcome));
    deps.registry.close(c.id);
  }
  return { outcome: totals.outcome, lines: totals.lines.length, calls };
}

/** An automatic act order for one plan step, done with `partnerName`. */
function stepOrder(who: Twin, step: NextStep, partnerName: string | null, now: Date): OwnerOrder | null {
  let res = resolveAction({ action: step.action, target: partnerName });
  if (!res.ok) res = resolveAction({ action: placeOf(step.zone)?.mainAction ?? "sit" });
  if (!res.ok) return null;
  const action = withDish(res.action, step.dish);
  return {
    ...orderEnergy(staminaOf(who, now), action, step.zone),
    kind: "act",
    auto: true,
    zone: step.zone,
    targetName: partnerName,
    label: partnerName ? `${action.label} with ${partnerName}` : action.label,
    issuedAt: now.toISOString(),
    holdUntil: new Date(now.getTime() + actHoldMs(action)).toISOString(),
    action: { ...action, targetName: partnerName }
  };
}

/** "Take Sena to the garden", and she won't come: the twin goes there alone. */
async function goAlone(db: DB, twinId: string, now: Date): Promise<void> {
  const repo = new DrizzleTwinRepository(db);
  const all = await repo.listAll();
  const t = all.find((x) => x.id === twinId);
  if (t?.order?.kind !== "talk_to" || !t.order.trip) return;
  const { next } = t.order;
  const applied = applyCommand({ ...t, order: null }, t.order.trip, all, now);
  if (!applied.changed || !applied.twin.order) return;
  await repo.save({ ...applied.twin, order: { ...applied.twin.order, ...(next ? { next } : {}) } });
}

/** The place and activity of a trip, as a plan. */
function planFromTrip(trip: TwinCommand | undefined): NextStep[] | null {
  const action = trip?.type === "act" ? findAction(trip.action) : null;
  const place = placeOf(trip?.type === "go" ? trip.zone : action?.place);
  return place ? [{ zone: place.zone, action: action?.id ?? place.mainAction, partner: null, narrative: "" }] : null;
}

/**
 * End the walk-over-to-talk order (talk_to someone in `names`) of these twins, read
 * fresh. One given after the talk began (`since`) is the player's newer word: it stays.
 */
async function freeWalkers(db: DB, twins: Twin[], names: string[], now: Date, since = Infinity): Promise<void> {
  const repo = new DrizzleTwinRepository(db);
  const fresh = await repo.listAll();
  for (const t of twins) {
    const f = fresh.find((x) => x.id === t.id);
    if (f?.order?.kind !== "talk_to" || !names.some((n) => same(n, f.order!.targetName ?? ""))) continue;
    if (Date.parse(f.order.issuedAt) > since) continue;
    await repo.save(orderOver(f, now));
  }
}

/** A one-step plan at the place a goal names ("go to the cinema with me" → the cinema), else null. */
function planFromGoal(goal: string | null): NextStep[] | null {
  const place = goal ? placeOf(normalizeZone(goal)) : undefined;
  return place ? [{ zone: place.zone, action: place.mainAction, partner: null, narrative: "" }] : null;
}

const SLEEP_STEP: NextStep = { zone: "home", action: "sleep", partner: null, narrative: "" };

/**
 * What the talk changes: on yes (or yes-with-a-condition) everyone does the plan
 * together; a yes about feelings changes the target's feeling; every outcome
 * shifts A↔B feelings, leaves a memory for everyone and saves the talk.
 */
export async function applyPersuasionOutcome(
  db: DB, r: PersuasionTotals, persuader: Twin, target: Twin, group: Twin[], now: Date, since?: number
): Promise<void> {
  const repo = new DrizzleTwinRepository(db);
  const memRepo = new DrizzleMemoryRepository(db);
  const relRepo = new DrizzleRelationshipRepository(db);
  const members = [persuader, target, ...group];
  const remember = (twinId: string, content: string, importance = 2) =>
    memRepo.append({ id: randomUUID(), twinId, kind: "chat", content, importance, createdAt: now.toISOString() });

  const agreed = r.outcome === "yes" || r.outcome === "condition";
  // the AI may agree without writing a plan: go where the goal names ("go to the cinema with me")
  // a trip the player asked for goes where the player said
  const planned = planFromTrip(persuader.order?.trip) ??
    (r.plan && r.plan.length > 0 ? r.plan : agreed && !r.feeling ? planFromGoal(r.goal) : null);
  /** members who got a new order now (the others' trip to the talk is over) */
  const moved = new Set<string>();
  if (agreed && planned) {
    for (const m of members) {
      const partner = members.find((x) => x.id !== m.id)!.name;
      const plan = planned.map((s) => ({ ...s, partner, narrative: s.narrative || `${m.name} goes with ${partner}.` }));
      const order = m.order;
      const active = isOrderActive(order, now);
      const cooking = active && order!.action?.id === "cook"; // a started meal always finishes
      // a newer order of the player's own wins (the trip to the talk itself doesn't count)
      const playerOrder = active && !order!.auto && order!.kind !== "talk_to";
      if (cooking || playerOrder || (m.id === target.id && r.outcome === "condition")) {
        setQueuedSteps(m.id, plan);
        continue;
      }
      if (isTired(staminaOf(m, now)) && isTiring(findAction(plan[0].action) ?? null, plan[0].zone)) {
        setQueuedSteps(m.id, [SLEEP_STEP, ...plan]); // sleep first, then join
        continue;
      }
      const next = stepOrder(m, plan[0], partner, now);
      if (!next) continue;
      await repo.save({ ...settled(m, now), locationZone: plan[0].zone, order: { ...next, ...(order?.kind === "talk_to" && order.next ? { next: order.next } : {}) } });
      moved.add(m.id);
      setQueuedSteps(m.id, plan.slice(1));
    }
  }

  // the walk over to talk is done: whoever came for the talk is free again
  await freeWalkers(db, members.filter((m) => !moved.has(m.id)), members.map((m) => m.name), now, since);

  if (r.outcome === "yes" && r.feeling) {
    const toward = (await repo.listAll()).find((t) => t.id !== target.id && same(t.name, r.feeling!.toward));
    if (toward) {
      await relRepo.applyDelta(target.id, toward.id, r.feeling.delta);
      await remember(target.id, `${target.name} feels ${r.feeling.delta >= 0 ? "warmer" : "cooler"} toward ${toward.name} after talking with ${persuader.name}.`);
    }
  }

  if (r.deltaAtoB !== 0) await relRepo.applyDelta(persuader.id, target.id, r.deltaAtoB);
  if (r.deltaBtoA !== 0) await relRepo.applyDelta(target.id, persuader.id, r.deltaBtoA);

  const moment = outcomeLine(target.name, r.outcome, r.condition);
  const what = r.summary ?? (r.goal ? `${persuader.name} tried to convince ${target.name} to ${r.goal}` : `${persuader.name} tried to convince ${target.name}`) + (r.summary ? "" : `: ${moment.replace(/^\P{L}+/u, "")}.`);
  for (const m of members) await remember(m.id, what);

  // keep the whole talk for the Talks tab; a failed save never breaks the outcome
  try {
    await new DrizzleConversationRepository(db).add({
      zone: r.zone ?? target.locationZone, kind: "persuade", twins: twinRefs(members), lines: r.lines, moment
    });
  } catch (e) {
    console.error("saving the persuasion failed:", e);
  }
}
