import { ACTIONS, PLACES, MAX_STAMINA, TIRED_BELOW, type Twin, type BeatResult, type Verb, type SocialMove, type LlmClient, type Memory } from "@aivillage/shared";
import { activityDelta, staminaOf } from "../sim/activity.js";
import { cookEnergyText } from "./nextStepPlanner.js";
import { ownLifeLines } from "./identity.js";
import { timeLine } from "../sim/villageTime.js";

const ACTION_LIST = ACTIONS.map((a) => (a.target ? `${a.id} (with someone)` : a.id)).join(", ");
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
const studyDelta = activityDelta({ id: "study", place: "library" }, "library");

/** Every place with its energy effect, e.g. "pool (-12 energy)"; the kitchen and the library per activity. */
const PLACE_LIST = PLACES.map((p) => {
  if (p.zone === "home") return `home (sleep: energy back to 100)`;
  if (p.zone === "kitchen") return `kitchen (${cookEnergyText()})`;
  if (p.zone === "library") return `library (read ${signed(p.stamina)} energy, study ${signed(studyDelta)} energy)`;
  return `${p.zone} (${signed(p.stamina)} energy)`;
}).join(", ");

export interface PlanContext {
  nearbyTwinNames: string[];
  recentMemories: Memory[];
  /** this twin's current feelings toward others, as "Name: label" pairs */
  relationships?: { name: string; label: string }[];
  /** v3: what the player shared in chat — the twin's own life, fuel for gossip & goals */
  ownerFacts?: string[];
  /** a big move is due: push the twin toward "bigmove" this beat */
  nudgeBigMove?: boolean;
  /** when this happens (default: now) */
  now?: Date;
  /** legacy (v1 build loop) — ignored by the social prompt */
  activeProject?: { type: string; stepsDone: number; stepsTotal: number } | null;
}

export function buildPrompt(twin: Twin, ctx: PlanContext): string {
  const memo = ctx.recentMemories.map((m) => `- ${m.content}`).join("\n") || "- (nothing yet)";
  const rels =
    ctx.relationships && ctx.relationships.length > 0
      ? ctx.relationships.map((r) => `- ${r.name}: ${r.label}`).join("\n")
      : "- you barely know anyone yet";
  return [
    `You are ${twin.name}, living in AiVillage — a small village buzzing with friendships, rivalries and gossip.`,
    `Personality: ${twin.traits.join(", ") || "unremarkable"}. Your social goal: ${twin.goals.join(", ") || "find your place"}.`,
    `You are at "${twin.locationZone}". Villagers around: ${ctx.nearbyTwinNames.join(", ") || "no one"}.`,
    timeLine(ctx.now),
    `Your energy: ${staminaOf(twin)}/100. Below ${TIRED_BELOW} you are tired: go home and sleep instead of anything tiring (cooking too).`,
    `How you feel about people:\n${rels}`,
    ...(ctx.ownerFacts && ctx.ownerFacts.length > 0
      ? [...ownLifeLines(ctx.ownerFacts), `Let your own life drive your gossip, plans and choices.`]
      : []),
    `What you just did:\n${memo}`,
    `Choose ONE action for this moment. Options:`,
    `- "chat": strike up a conversation (target = a villager's name)`,
    `- "bond": a kind gesture toward someone — help, gift, invite (target = name)`,
    `- "scheme": advance your social goal quietly (target = null)`,
    `- "move": go to another zone (target = zone name). Places: ${PLACE_LIST}`,
    `- "act": do something real with your body — action = one of: ${ACTION_LIST}; or a short everyday action of your own (e.g. "play guitar") with an emoji. target = a villager's name for "(with someone)" actions, else null. Touching needs a friendly relationship.`,
    `- "bigmove": a BIG dramatic step — kind must be one of "confront" (a rival), "confess" (tell someone how much they mean to you: a friend that they are your closest one, a relative as family), "party" (throw one, target = guest of honour), "reconcile" (make peace). It is a big step, so use it when it truly matters.`,
    ...(ctx.nudgeBigMove ? [`Something big is brewing: if a big move truly fits how you feel about someone, choose "bigmove" now.`] : []),
    `Stay in character, react to how you feel about people, do NOT repeat what you just did.`,
    `Respond ONLY with strict JSON: {"verb":"chat|bond|scheme|move|act|bigmove","target":<name-or-zone-or-null>,"kind":<confront|confess|party|reconcile|null>,"action":<action-or-null>,"emoji":<emoji-or-null>,"narrative":"<one vivid third-person sentence>"}`
  ].join("\n");
}

const VALID_VERBS: Verb[] = ["work", "socialize", "move", "chat", "bond", "scheme", "bigmove", "act"];
const VALID_MOVES: SocialMove[] = ["confront", "confess", "party", "reconcile"];

export function parseBeat(raw: string): BeatResult {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("no JSON object found in LLM response");
  const obj = JSON.parse(match[0]) as {
    verb?: string; target?: string | null; kind?: string | null; action?: string | null; emoji?: string | null; narrative?: string;
  };
  if (!obj.verb || !VALID_VERBS.includes(obj.verb as Verb)) {
    throw new Error(`invalid verb: ${String(obj.verb)}`);
  }
  let kind: SocialMove | null = null;
  if (obj.verb === "bigmove") {
    if (!obj.kind || !VALID_MOVES.includes(obj.kind as SocialMove)) {
      throw new Error(`invalid bigmove kind: ${String(obj.kind)}`);
    }
    kind = obj.kind as SocialMove;
  }
  if (obj.verb === "act") {
    const action = typeof obj.action === "string" ? obj.action.trim().slice(0, 40) : "";
    if (!action) throw new Error("act without an action");
    return {
      verb: "act", target: obj.target ?? null, kind: null, action,
      emoji: typeof obj.emoji === "string" && obj.emoji.trim() ? obj.emoji.trim().slice(0, 8) : null,
      narrative: String(obj.narrative ?? "")
    };
  }
  return { verb: obj.verb as Verb, target: obj.target ?? null, kind, narrative: String(obj.narrative ?? "") };
}

export async function planBeat(twin: Twin, ctx: PlanContext, llm: LlmClient): Promise<BeatResult> {
  const raw = await llm.generate(buildPrompt(twin, ctx));
  return parseBeat(raw);
}
