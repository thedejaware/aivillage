import { randomUUID } from "node:crypto";
import {
  INVITE_ANSWER_MS, INVITE_DECIDED_SHOW_MS, INVITE_GAP_MS, MAX_STAMINA, actHoldMs, findAction, invitationText, isCharging,
  isMainTwin, isOrderActive, isTired, placeOf, resolveAction, restPlaceFor,
  type InvitationView, type LlmClient, type OwnerOrder, type PerformedAction, type PlaceId, type Relationship, type Twin
} from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { DrizzleConversationRepository, twinRefs } from "../db/conversationRepository.js";
import { placeOptions, type NextStep } from "../agent/nextStepPlanner.js";
import { REST_ACTION, canJoinMoment, isTiring, orderEnergy, settled, staminaOf, withDish } from "./activity.js";
import { plainStory } from "./story.js";
import { timeLine } from "./villageTime.js";
import { NO_FAMILY, feelingLabel, otherFamilyLines, type Family } from "../agent/family.js";
import { loadFamily } from "../db/familyRepository.js";
import { queuedSteps, setQueuedSteps } from "./stepQueue.js";

/**
 * C. Invitations to the player's twin: one or two other twins are going
 * somewhere and ask it to join. One card at a time ("Sena and Ravi are going to
 * the cinema. Join?"); without an answer the twin decides by itself after
 * INVITE_ANSWER_MS. Feelings change either way.
 */

// --- The card: one at a time, a gap between cards, the twin's own answer on timeout ---

type CardInput = Pick<InvitationView, "kind" | "fromTwinIds" | "fromNames" | "text" | "zone" | "action">;

export class InvitationBox {
  private card: InvitationView | null = null;
  private lastOpenAt: number | null = null;
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private clearTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly emit: (v: InvitationView | null) => void,
    private readonly now: () => Date = () => new Date()
  ) {}

  current(): InvitationView | null {
    return this.card;
  }

  /** No card showing, and INVITE_GAP_MS since the last one opened. */
  canOpen(): boolean {
    if (this.card) return false;
    return this.lastOpenAt === null || this.now().getTime() - this.lastOpenAt >= INVITE_GAP_MS;
  }

  /** Show a new card; `onTimeout` runs once if nobody answers within INVITE_ANSWER_MS. */
  open(v: CardInput, onTimeout: (v: InvitationView) => void): InvitationView {
    this.stop();
    const t = this.now().getTime();
    const card: InvitationView = {
      id: randomUUID(),
      ...v,
      createdAt: new Date(t).toISOString(),
      decideAt: new Date(t + INVITE_ANSWER_MS).toISOString(),
      decided: null
    };
    this.card = card;
    this.lastOpenAt = t;
    this.emit(card);
    this.answerTimer = setTimeout(() => {
      this.answerTimer = undefined;
      if (this.card?.id === card.id && !this.card.decided) onTimeout(this.card);
    }, INVITE_ANSWER_MS);
    return card;
  }

  /** Answer the open card (once): shows the decision for INVITE_DECIDED_SHOW_MS, then the card goes away. */
  decide(id: string, d: NonNullable<InvitationView["decided"]>): InvitationView | null {
    if (!this.card || this.card.id !== id || this.card.decided) return null;
    clearTimeout(this.answerTimer);
    this.answerTimer = undefined;
    const decided: InvitationView = { ...this.card, decided: d };
    this.card = decided;
    this.emit(decided);
    this.clearTimer = setTimeout(() => {
      this.clearTimer = undefined;
      if (this.card?.id === id) {
        this.card = null;
        this.emit(null);
      }
    }, INVITE_DECIDED_SHOW_MS);
    return decided;
  }

  /** Show what the decision actually did on the decided card ("Sena left the village"). */
  retext(id: string, text: string): void {
    if (!this.card || this.card.id !== id || !this.card.decided) return;
    this.card = { ...this.card, decided: { ...this.card.decided, text } };
    this.emit(this.card);
  }

  /** Take the card away with no answer, as if none had ever been shown (everyone left the village). */
  clear(): void {
    this.stop();
    this.lastOpenAt = null;
    if (!this.card) return;
    this.card = null;
    this.emit(null);
  }

  /** Cancel the timers (shutdown, or a new card replacing the old one). */
  stop(): void {
    clearTimeout(this.answerTimer);
    clearTimeout(this.clearTimer);
    this.answerTimer = undefined;
    this.clearTimer = undefined;
  }
}

// --- Who invites, where to ---

const listNames = (names: string[]): string =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Asleep: sleeping at home, or at the house getting energy back. */
function isAsleep(t: Twin, now: Date): boolean {
  if (!isOrderActive(t.order, now)) return false;
  if (t.order!.action?.id === "sleep") return true;
  return t.order!.zone === "home" && isCharging(t.stamina ?? MAX_STAMINA, t.order, now);
}

/** The player's twin can get a card: not asleep, not under a player order, not in a talk, not mid-meal. */
export function mainCanBeInvited(main: Twin, now: Date, inTalk: boolean): boolean {
  if (inTalk) return false;
  if (isOrderActive(main.order, now) && !main.order!.auto) return false;
  if (isOrderActive(main.order, now) && main.order!.action?.id === "cook") return false; // a started meal always finishes
  return !isAsleep(main, now);
}

/** A feeling this low toward the player's twin: never invites it. */
const RIVAL_AT = -20;

/** Pick up to `n` twins, each draw weighted by its weight (no repeats). */
function weightedPick<T>(items: { item: T; weight: number }[], n: number, random: () => number): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < n && pool.length > 0) {
    const total = pool.reduce((s, x) => s + x.weight, 0);
    let r = random() * total;
    let i = 0;
    while (i < pool.length - 1 && r >= pool[i].weight) {
      r -= pool[i].weight;
      i++;
    }
    out.push(pool.splice(i, 1)[0].item);
  }
  return out;
}

/**
 * One or two free twins invite the player's twin, friends more often than
 * others (a rival never does), to a place with room for all of them; the
 * place's main activity. Nothing tiring when anyone in the group is tired.
 */
export function chooseInvitation(
  main: Twin, all: Twin[], rels: Relationship[], now: Date, random: () => number
): { inviters: Twin[]; zone: string; action: string } | null {
  const feeling = (t: Twin) => rels.find((r) => r.fromTwinId === t.id && r.toTwinId === main.id)?.score ?? 0;
  const candidates = all
    .filter((t) => t.id !== main.id && canJoinMoment(t, now) && feeling(t) > RIVAL_AT)
    .map((t) => ({ item: t, weight: feeling(t) - RIVAL_AT }));
  if (candidates.length === 0) return null;

  const wanted = random() < 0.5 ? 1 : 2;
  const chosen = weightedPick(candidates, Math.min(wanted, candidates.length), random);
  for (let size = chosen.length; size >= 1; size--) {
    const inviters = chosen.slice(0, size);
    const group = [main, ...inviters];
    const anyTired = group.some((t) => isTired(staminaOf(t, now)));
    const ids = new Set(inviters.map((t) => t.id));
    // where the group goes: the spots the inviters hold now don't count against it
    const places = placeOptions(all.filter((t) => !ids.has(t.id)), main.id, now).filter((p) => {
      const action = p.actions[0];
      if (p.zone === "home" || !action || p.free < group.length) return false;
      return !(anyTired && action.tiring);
    });
    if (places.length === 0) continue;
    const place = places[Math.min(places.length - 1, Math.floor(random() * places.length))];
    return { inviters, zone: place.zone, action: place.actions[0].id };
  }
  return null;
}

// --- The twin's own answer ---

const BUSY_LINE = "I can't right now — maybe next time!";

/** Without an AI: join friends when rested enough for it. */
function ruleAnswer(avgFeeling: number, tooTired: boolean): { accept: boolean; line: string } {
  if (tooTired) return { accept: false, line: "I'm too tired right now — next time!" };
  if (avgFeeling >= 0) return { accept: true, line: "Sounds fun — I'm coming!" };
  return { accept: false, line: "Not this time, thanks." };
}

export function buildDecisionPrompt(
  main: Twin, inv: InvitationView, feelings: { id: string; name: string; score: number }[], stamina: number, doing: string,
  family: Family = NO_FAMILY, now: Date = new Date()
): string {
  const place = placeOf(inv.zone)?.label ?? "somewhere";
  const action = findAction(inv.action ?? "")?.label ?? null;
  const tired = isTired(stamina);
  return [
    `You are ${main.name}, living in AiVillage — a small village along one main street.`,
    `Personality: ${main.traits.join(", ") || "unremarkable"}. Your goal: ${main.goals.join(", ") || "find your place"}.`,
    timeLine(now),
    `Right now you are: ${doing}.`,
    `Your energy: ${stamina}/100.${tired ? " You are TIRED: something tiring would have to wait until you have slept." : ""}`,
    `How you feel about them:\n${feelings.map((f) => `- ${f.name}: ${feelingLabel(family, main.id, f.id, f.score)} (${f.score})`).join("\n")}`,
    ...otherFamilyLines([main], family),
    `${listNames(inv.fromNames)} invite you: they are going to ${place}${action ? ` to ${action}` : ""}, and ask you to join them now.`,
    `Decide in character whether you go with them — your feelings, your energy, what you are doing.`,
    `Say one short, natural line to them, in the first person, as yourself.`,
    `Respond ONLY with strict JSON: {"accept": true or false, "line": "<what you say to them>"}`
  ].join("\n");
}

function parseDecision(raw: string): { accept: boolean; line: string } {
  const text = raw.match(/\{[\s\S]*\}/)?.[0];
  if (!text) throw new Error("no JSON in the answer");
  const obj = JSON.parse(text) as { accept?: unknown; line?: unknown };
  const line = typeof obj.line === "string" ? obj.line.trim().slice(0, 200) : "";
  if (typeof obj.accept !== "boolean" || !line) throw new Error("bad decision JSON");
  return { accept: obj.accept, line };
}

/**
 * Nobody answered the card: the twin decides itself, in character. Under the
 * player's order it declines without asking the AI (that order is the newest
 * word); without an AI, or when the AI fails, a simple rule decides.
 */
export async function decideByItself(
  main: Twin, inv: InvitationView, llm: LlmClient | null, db: DB, now: Date
): Promise<{ accept: boolean; line: string }> {
  if (isOrderActive(main.order, now) && !main.order!.auto) return { accept: false, line: BUSY_LINE };

  const relRepo = new DrizzleRelationshipRepository(db);
  const feelings = await Promise.all(
    inv.fromTwinIds.map(async (id, i) => ({ id, name: inv.fromNames[i] ?? "someone", score: (await relRepo.get(main.id, id))?.score ?? 0 }))
  );
  const avg = feelings.length > 0 ? feelings.reduce((s, f) => s + f.score, 0) / feelings.length : 0;
  const stamina = staminaOf(main, now);
  const tooTired = isTired(stamina) && isTiring(findAction(inv.action ?? "") ?? null, inv.zone ?? "");
  if (!llm) return ruleAnswer(avg, tooTired);

  const doing = isOrderActive(main.order, now) ? main.order!.label : "free, nothing in particular";
  try {
    return parseDecision(await llm.generate(buildDecisionPrompt(main, inv, feelings, stamina, doing, await loadFamily(db, await new DrizzleTwinRepository(db).listAll()), now)));
  } catch (e) {
    console.warn(`invitation decision for ${main.name} failed, using rules:`, (e as Error).message);
    return ruleAnswer(avg, tooTired);
  }
}

// --- Going (or not) ---

/** An automatic act order at the place, like a step of the twin's own plan. */
function goOrder(who: Twin, action: PerformedAction, zone: string, withName: string | null, now: Date, story: string): OwnerOrder {
  return {
    ...orderEnergy(staminaOf(who, now), action, zone),
    kind: "act",
    auto: true,
    zone,
    targetName: withName,
    label: withName ? `${action.label} with ${withName}` : action.label,
    issuedAt: now.toISOString(),
    holdUntil: new Date(now.getTime() + actHoldMs(action)).toISOString(),
    action: { ...action, targetName: withName },
    story: { text: story }
  };
}

/** The invitation's activity, resolved once so a shared meal is the same dish for everyone. */
function invitedAction(inv: Pick<InvitationView, "zone" | "action">): PerformedAction | null {
  const place = placeOf(inv.zone);
  if (!place) return null;
  let res = resolveAction({ action: inv.action ?? place.mainAction });
  if (!res.ok) res = resolveAction({ action: place.mainAction });
  return res.ok ? withDish(res.action) : null;
}

/**
 * Send a twin to the place now — or, when it is in the middle of a meal or too
 * tired for it, put the step first on its to-do list (sleep first when tired).
 * A twin under the player's order is left alone unless `obey` (the player's
 * own twin saying yes: the newest word wins).
 */
async function sendTwin(
  db: DB, who: Twin, action: PerformedAction, zone: string, withName: string | null, now: Date, obey: boolean,
  story = plainStory(who.name, zone, action.label, withName)
): Promise<boolean> {
  if (!obey && isOrderActive(who.order, now) && !who.order!.auto) return false;
  const step: NextStep = {
    zone: zone as PlaceId, action: action.id, partner: withName,
    narrative: story,
    ...(action.dish ? { dish: action.dish } : {})
  };
  const cooking = isOrderActive(who.order, now) && who.order!.action?.id === "cook";
  const tooTired = isTired(staminaOf(who, now)) && isTiring(action, zone);
  if (cooking || tooTired) {
    const home = restPlaceFor(staminaOf(who, now));
    const sleep: NextStep = { zone: home, action: REST_ACTION[home] ?? "sleep", partner: null, narrative: plainStory(who.name, home, findAction(REST_ACTION[home] ?? "sleep")?.label ?? "sleep") };
    setQueuedSteps(who.id, [...(tooTired ? [sleep] : []), step, ...queuedSteps(who.id)]);
    return true;
  }
  await new DrizzleTwinRepository(db).save({ ...settled(who, now), locationZone: zone, order: goOrder(who, action, zone, withName, now, story) });
  return true;
}

/**
 * The card was answered (by the player or by the twin itself). Inviters who
 * left the village are skipped; when none are left nothing moves. Yes: everyone
 * goes together, feelings +3 both ways. No: the others go anyway, and feel it a
 * little (−2). Saved for the Talks tab as an "invite". Returns the card's text.
 */
export async function applyInvitationAnswer(
  db: DB, inv: InvitationView, accept: boolean, now: Date, line?: string
): Promise<string> {
  const repo = new DrizzleTwinRepository(db);
  const memRepo = new DrizzleMemoryRepository(db);
  const relRepo = new DrizzleRelationshipRepository(db);
  const all = await repo.listAll();
  const inviters = inv.fromTwinIds.map((id) => all.find((t) => t.id === id)).filter((t): t is Twin => Boolean(t));
  if (inviters.length === 0) return `${listNames(inv.fromNames)} left the village`;

  const place = placeOf(inv.zone);
  const action = invitedAction(inv);
  const names = listNames(inviters.map((t) => t.name));
  if (!place || !action) return `${names} changed their plans`;
  const main = all.find(isMainTwin) ?? null;
  const remember = (twinId: string, content: string) =>
    memRepo.append({ id: randomUUID(), twinId, kind: "act", content, importance: 2, createdAt: now.toISOString() });

  let result: string;
  if (accept && main) {
    await sendTwin(db, main, action, place.zone, inviters[0].name, now, true,
      `${main.name} joined ${names} to ${action.label} at ${place.label}.`);
    for (const t of inviters) {
      await sendTwin(db, t, action, place.zone, main.name, now, false, `${main.name} joined ${t.name} to ${action.label} at ${place.label}.`);
    }
    for (const t of inviters) {
      await relRepo.applyDelta(main.id, t.id, 3);
      await relRepo.applyDelta(t.id, main.id, 3);
    }
    result = `✅ Going to ${place.label} with ${names}`;
  } else {
    for (const t of inviters) {
      // already there from the invitation: keep going; else set off now
      if (isOrderActive(t.order, now) && t.order!.zone === place.zone) continue;
      const other = inviters.find((x) => x.id !== t.id)?.name ?? null;
      await sendTwin(db, t, action, place.zone, other, now, false);
    }
    if (main) {
      for (const t of inviters) {
        await relRepo.applyDelta(t.id, main.id, -2);
        await remember(t.id, `${main.name} said no when ${t.name} asked them to ${action.label} together.`);
      }
      await remember(main.id, `${main.name} said no when ${names} asked to ${action.label} together at ${place.label}.`);
    }
    result = `❌ ${names} went to ${place.label} without you`;
  }

  // Keep it for the Talks tab; a failed save never stops the answer.
  try {
    const answer = line ?? (accept ? "Sure, I'm coming!" : "Not this time — have fun!");
    await new DrizzleConversationRepository(db).add({
      zone: place.zone, kind: "invite", twins: twinRefs(main ? [...inviters, main] : inviters),
      lines: [{ speaker: inviters[0].name, text: inv.text }, ...(main ? [{ speaker: main.name, text: answer }] : [])],
      moment: result
    });
  } catch (e) {
    console.error("saving the invitation failed:", e);
  }
  return result;
}

// --- An invitation moment ---

export interface InvitationDeps {
  db: DB;
  llm: LlmClient | null;
  now: () => Date;
  random: () => number;
  inTalk: (twinId: string) => boolean;
  /** is any tab watching? When not, the twin's own decision uses the rule (no AI call). */
  isWatched?: () => boolean;
}

/**
 * Start an invitation: the inviters set off for the place now (they are going
 * anyway) and the card opens. Nobody answers → the twin decides itself. Returns
 * false when no card can open, the player's twin can't be invited, or nobody
 * is free to invite it.
 */
export async function startInvitation(box: InvitationBox, d: InvitationDeps): Promise<boolean> {
  if (!box.canOpen()) return false;
  const repo = new DrizzleTwinRepository(d.db);
  const now = d.now();
  const all = await repo.listAll();
  const main = all.find(isMainTwin);
  if (!main || !mainCanBeInvited(main, now, d.inTalk(main.id))) return false;
  const rels = await new DrizzleRelationshipRepository(d.db).listAll();
  const choice = chooseInvitation(main, all, rels, now, d.random);
  if (!choice) return false;
  const place = placeOf(choice.zone)!;
  const action = invitedAction(choice);
  if (!action) return false;

  for (const t of choice.inviters) {
    const other = choice.inviters.find((x) => x.id !== t.id)?.name ?? null;
    await sendTwin(d.db, t, action, choice.zone, other, now, false);
  }

  const names = choice.inviters.map((t) => t.name);
  const onTimeout = (v: InvitationView) => {
    void (async () => {
      try {
        const main = (await repo.listAll()).find(isMainTwin);
        const llm = d.isWatched && !d.isWatched() ? null : d.llm;
        const { accept, line } = main
          ? await decideByItself(main, v, llm, d.db, d.now())
          : { accept: false, line: BUSY_LINE };
        // claim the card first (the player answered meanwhile → the click wins), then act on it
        if (!box.decide(v.id, { by: "twin", answer: accept ? "yes" : "no", text: line })) return;
        const text = await applyInvitationAnswer(d.db, v, accept, d.now(), line);
        box.retext(v.id, `${text} — "${line}"`);
      } catch (e) {
        console.error("the twin's own invitation answer failed:", e);
        if (!box.decide(v.id, { by: "twin", answer: "no", text: "Maybe next time." })) box.retext(v.id, "Maybe next time.");
      }
    })();
  };

  box.open(
    { kind: "invite", fromTwinIds: choice.inviters.map((t) => t.id), fromNames: names, text: invitationText(names, place.label), zone: choice.zone, action: action.id },
    onTimeout
  );
  return true;
}
