import { randomUUID } from "node:crypto";
import { DEFAULT_ZONES, ZONE_DISPLAY, ZONE_TAGLINE, ACTIONS, KITCHEN_DISHES, MAX_STAMINA, TIRED_BELOW, findAction, isOrderActive, labelFor, placeOf } from "@aivillage/shared";
import type { Twin, Memory, LlmClient, LlmTool, ToolTurn, TwinCommand, OwnerOrder, PerformedAction } from "@aivillage/shared";
import type { DB } from "../db/client.js";
import { getDb } from "../db/appDb.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleMemoryRepository } from "../db/memoryRepository.js";
import { DrizzleRelationshipRepository } from "../db/relationshipRepository.js";
import { DrizzleChatRepository, type ChatMessage } from "../db/chatRepository.js";
import { normalizeZone, isPlainQuestion, parseCommand, applyCommand, commandAck, dishFromWords } from "./commands.js";
import { dishNamed, orderEnergy, settled, staminaOf } from "../sim/activity.js";
import { clearQueuedSteps } from "../sim/stepQueue.js";
import { ownLifeLines, spokenReply } from "../agent/identity.js";

export { normalizeZone, spokenReply };

/** Memory kind for things the player told the twin: its own life. The planner feeds on these. */
export const OWNER_FACT_KIND = "owner_fact";
const MAX_FACTS_PER_TURN = 3;
const MAX_GOALS = 3;
const HISTORY_TURNS = 12;

export interface ChatReply {
  reply: string;
  facts: string[];
  goal: string | null;
  /** what the owner told the twin to DO (null = just conversation) */
  command: TwinCommand | null;
}

export interface ChatContext {
  history: ChatMessage[];
  villageMemories: Memory[];
  ownerFacts: string[];
  /** the full map: everyone and where they are (twin is aware of the whole world) */
  villagers: { name: string; zone: string; feeling?: string }[];
  myZone: string;
}

const zoneLine = (name: string) =>
  `  - ${name} = "${ZONE_DISPLAY[name] ?? name}" (${ZONE_TAGLINE[name] ?? ""})`;

/** Persona + world + memory: shared by the tool-use and the JSON prompt. */
function contextLines(twin: Twin, ctx: ChatContext, message: string): string[] {
  const life =
    ctx.villageMemories.map((m) => `- ${m.content}`).join("\n") || "- (village life hasn't started yet)";
  const own = ownLifeLines(ctx.ownerFacts);
  const facts = own.length > 0 ? own.join("\n") : "About your own life: nothing noted yet — be curious!";
  const convo =
    ctx.history
      .map((m) => ({ who: m.role === "owner" ? "Them" : "You", said: m.role === "owner" ? m.content : spokenReply(twin.name, m.content, true) || "On it!" })) // an old narrated reply would be copied
      .map((m) => `${m.who}: ${m.said}`)
      .join("\n") ||
    "(this is your first conversation)";
  const map = DEFAULT_ZONES.map((z) => zoneLine(z.name)).join("\n");
  const people =
    ctx.villagers
      .map((v) => `  - ${v.name} is at ${ZONE_DISPLAY[v.zone] ?? v.zone}${v.feeling ? ` (your ${v.feeling})` : ""}`)
      .join("\n") || "  - (nobody else around)";
  return [
    `You are ${twin.name}, living in AiVillage, a tiny village full of friendships, rivalries and gossip. The person writing to you is ${twin.name} too: you are their reflection in the village. Their wishes are your wishes. In the village you never mention them, an "owner", or being told to do something.`,
    `Your personality: ${twin.traits.join(", ") || "still forming — mirror the person writing to you"}.`,
    `Your current goals in the village: ${twin.goals.join(", ") || "none yet — ask them what matters to them"}.`,
    `THE VILLAGE MAP (you know every corner of it). Venues (zone id = name):`,
    map,
    `You are currently at ${ZONE_DISPLAY[ctx.myZone] ?? ctx.myZone}. Your energy: ${staminaOf(twin)}/100 (below ${TIRED_BELOW} you are tired and need rest).`,
    `Right now you are: ${isOrderActive(twin.order, new Date()) ? twin.order!.label : "nothing special"}.`,
    `Who is where right now:`,
    people,
    `Your recent village life:\n${life}`,
    facts,
    `Conversation so far (all of it is already done: never act on it again):\n${convo}`,
    `They just said: "${message}"`,
    `Talk to them directly, as "you" ("Sure, I'm on my way!"). Never describe what they asked, what you were told or which tool you use.`,
    `Act only when they ask you to do something. A question or small talk gets an answer in words only: start nothing.`
  ];
}

/** JSON-in-text prompt — for brains without tool use (canned/offline). */
export function buildChatPrompt(twin: Twin, ctx: ChatContext, message: string): string {
  return [
    ...contextLines(twin, ctx, message),
    `Reply as ${twin.name}: warm, in character, 1-3 sentences. Ground everything in the REAL map and villagers above — never invent places or people. Be genuinely curious about their life. Never break character, never mention being an AI model.`,
    `You can also ACT immediately — set "action" to one of:`,
    `- {"type":"move","zone":"<zone id from the map>"} when you are asked to go somewhere`,
    `- {"type":"talk_to","name":"<villager name>"} when you are asked to talk to someone`,
    `- {"type":"stay"} when asked to stay put; {"type":"free"} when told to do whatever you like`,
    `- null otherwise.`,
    `Also extract:`,
    `- "facts": NEW facts about your own life just shared, worth remembering forever. Empty array if none. Each one a short first-person sentence about your own life ("I have a dog named Max").`,
    `- "goal": if you were just given a new mission for your village life, phrase it as a goal; else null.`,
    `Respond ONLY with strict JSON: {"reply":"...","facts":["..."],"goal":null,"action":null}`
  ].join("\n");
}

/** Tool-use prompt — Claude speaks in text and ACTS by calling tools in the same turn. */
export function buildChatToolPrompt(twin: Twin, ctx: ChatContext, message: string): string {
  return [
    ...contextLines(twin, ctx, message),
    `Reply as ${twin.name} in plain text: warm, in character, 1-3 sentences. Ground everything in the REAL map and villagers above — never invent places or people. Never break character, never mention being an AI model.`,
    `When they ask you to go somewhere, talk to someone, stay, or do as you like, call the matching tool in this same turn — the tool is what makes you actually do it, so never just say "yes" without calling it.`,
    `When they share a new fact about your life, call remember_fact. When they give you a new mission, call set_goal.`,
    `Always answer by calling a tool: the matching action, or just_talk when there is nothing to do. What you say goes in its "say" field; write no other text.`
  ].join("\n");
}

/** Speech is part of the call: asked for beside it, the model thought aloud there, or talked and forgot to act. */
const withSay = (tool: LlmTool): LlmTool => ({
  ...tool,
  input_schema: {
    ...tool.input_schema,
    properties: { say: { type: "string", description: "what you say to them out loud, 1-3 sentences" }, ...tool.input_schema.properties },
    required: ["say", ...(tool.input_schema.required ?? [])]
  }
});

/** The tools the twin can use from a conversation. Enums keep the model on the real map. */
export function buildChatTools(villagerNames: string[]): LlmTool[] {
  const tools: LlmTool[] = [
    {
      name: "just_talk",
      description: "Only answer in words, without doing anything. Use for questions and small talk.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "go_to",
      description: "Walk to a venue in the village right now. Use when you are asked to go somewhere.",
      input_schema: {
        type: "object",
        properties: { place: { type: "string", enum: DEFAULT_ZONES.map((z) => z.name), description: "zone id from the map" } },
        required: ["place"]
      }
    },
    {
      name: "talk_to",
      description: "Walk over to a villager and talk with them. Use when you are asked to talk to, find or visit someone, or to pass a message on (\"tell Mom dinner is ready\").",
      input_schema: {
        type: "object",
        properties: {
          name: { type: "string", enum: villagerNames, description: "the villager's name" },
          message: { type: "string", description: "optional: what you want to tell them, as your own words" }
        },
        required: ["name"]
      }
    },
    {
      name: "persuade",
      description: "Walk over to a villager and try to convince them of something you want: an activity (\"come to the cinema with me\") or about feelings toward someone (\"forgive Ravi\"). Use when you are asked to convince, persuade or ask someone to do something. They may say yes, no, ask questions or set a condition.",
      input_schema: {
        type: "object",
        properties: {
          name: { type: "string", enum: villagerNames, description: "the villager's name" },
          goal: { type: "string", description: "what you want them to agree to, in a few words (e.g. \"go to the cinema\")" }
        },
        required: ["name", "goal"]
      }
    },
    {
      name: "do_action",
      description:
        `Do something with your body, right now. Known actions: ${ACTIONS.map((a) => a.id).join(", ")}. ` +
        "Place activities (swim, sunbathe, work_out, run, ride_bike, watch_movie, ride_coaster, garden, drink_juice, eat, drink_coffee, read, read_library, study, cook, sleep…) walk you to their place first. " +
        "cook = go to the kitchen, prepare and cook a dish, then eat it at the long table (pass the dish). read_library / study = read or study at the library. " +
        "For a place activity you can invite a villager along as the target (\"take Sena to the cinema\" = watch_movie with target Sena); they may say no. " +
        "Tiring activities (gym, pool, bikes, rollercoaster, studying, cooking…) use energy; when you are tired you will go home and sleep first. " +
        "Social ones (hug, kiss_cheek, high_five, handshake, dance_together) need a target villager, who may refuse if they don't like you. " +
        "For anything else a person can really do (e.g. 'play guitar'), pass a short action text and an emoji — it will be mimed. " +
        "Never: violence, anything sexual (kisses are on the cheek only), flying, teleporting or leaving the village.",
      input_schema: {
        type: "object",
        properties: {
          action: { type: "string", description: "an action id from the list, or a short free action" },
          target: { type: "string", enum: villagerNames, description: "the villager to do it with (social actions) or to invite along to a place activity" },
          emoji: { type: "string", description: "one emoji for a free action" },
          dish: { type: "string", description: `only for cook: the dish to cook, as it was named (e.g. ${KITCHEN_DISHES.slice(0, 4).map((d) => d.name).join(", ")}); leave out to pick one yourself` }
        },
        required: ["action"]
      }
    },
    {
      name: "stay_here",
      description: "Stay where you are and do not wander off. Use when you are told to stay, wait or stop.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "be_free",
      description: "Go back to living your own village life. Use when you are told you can do whatever you like.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "remember_fact",
      description: "Remember a NEW fact about your own life that was just shared, as a short first-person sentence about your own life (\"I have a dog named Max\").",
      input_schema: { type: "object", properties: { fact: { type: "string" } }, required: ["fact"] }
    },
    {
      name: "set_goal",
      description: "Adopt a new mission for your village life that you were just given.",
      input_schema: { type: "object", properties: { goal: { type: "string" } }, required: ["goal"] }
    }
  ];
  return tools.map(withSay);
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** What the twin says aloud: the fullest "say" of its calls; the text around them only when there is none. */
const saidAloud = (turn: ToolTurn): string =>
  turn.toolCalls.map((c) => str(c.input.say) ?? "").reduce((a, b) => (b.length > a.length ? b : a), "") || turn.text.trim();

/** Read one tool-use turn into a chat reply. Unknown places/people are dropped. */
export function parseToolTurn(turn: ToolTurn, villagerNames: string[]): ChatReply {
  const out: ChatReply = { reply: saidAloud(turn), facts: [], goal: null, command: null };
  const villager = (v: unknown): string | null => {
    const wanted = (str(v) ?? "").toLowerCase();
    return villagerNames.find((n) => n.toLowerCase() === wanted) ?? null;
  };
  for (const call of turn.toolCalls) {
    switch (call.name) {
      case "go_to": {
        const zone = normalizeZone(str(call.input.place) ?? "");
        if (zone) out.command = { type: "go", zone };
        break;
      }
      case "talk_to": {
        const name = villager(call.input.name);
        const message = str(call.input.message);
        if (name) out.command = message ? { type: "talk_to", targetName: name, message } : { type: "talk_to", targetName: name };
        break;
      }
      case "persuade": {
        const name = villager(call.input.name);
        const goal = str(call.input.goal);
        if (name) out.command = goal ? { type: "persuade", targetName: name, goal } : { type: "talk_to", targetName: name };
        break;
      }
      case "do_action": {
        const action = str(call.input.action);
        const emoji = str(call.input.emoji);
        if (!action) break;
        const target = villager(call.input.target);
        // the model wrote the whole thing as words ("cook sushi"): read it like the owner's words
        const words = findAction(action) ? null : parseCommand(action, villagerNames);
        if (words?.type === "act" && words.action === "cook") {
          out.command = { ...words, target: target ?? words.target };
          break;
        }
        const dish = findAction(action)?.id === "cook" ? dishNamed(str(call.input.dish) ?? "") : null;
        out.command = { type: "act", action, target, ...(emoji ? { emoji } : {}), ...(dish ? { dish } : {}) };
        break;
      }
      case "stay_here":
        out.command = { type: "stay" };
        break;
      case "be_free":
        out.command = { type: "free" };
        break;
      case "remember_fact": {
        const fact = str(call.input.fact);
        if (fact && out.facts.length < MAX_FACTS_PER_TURN) out.facts.push(fact);
        break;
      }
      case "set_goal":
        out.goal = str(call.input.goal) ?? out.goal;
        break;
    }
  }
  return out;
}

function parseJsonAction(action: { type?: unknown; zone?: unknown; name?: unknown } | null | undefined): TwinCommand | null {
  if (!action) return null;
  if ((action.type === "move" || action.type === "go") && typeof action.zone === "string") {
    const zone = normalizeZone(action.zone);
    return zone ? { type: "go", zone } : null;
  }
  if (action.type === "talk_to" && typeof action.name === "string" && action.name.trim()) {
    return { type: "talk_to", targetName: action.name.trim() };
  }
  if (action.type === "stay") return { type: "stay" };
  if (action.type === "free") return { type: "free" };
  return null;
}

/** Defensive parse: malformed output degrades to a plain reply, never throws. */
export function parseChatReply(raw: string): ChatReply {
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const obj = JSON.parse(match[0]) as {
        reply?: unknown; facts?: unknown; goal?: unknown;
        action?: { type?: unknown; zone?: unknown; name?: unknown } | null;
      };
      if (typeof obj.reply !== "string" || !obj.reply.trim()) {
        // valid JSON, but not a chat reply (e.g. the canned brain's beat output)
        return { reply: "", facts: [], goal: null, command: null };
      }
      const facts = Array.isArray(obj.facts)
        ? obj.facts.filter((f): f is string => typeof f === "string" && f.trim().length > 0).slice(0, MAX_FACTS_PER_TURN)
        : [];
      const goal = typeof obj.goal === "string" && obj.goal.trim() ? obj.goal.trim() : null;
      return { reply: obj.reply.trim(), facts, goal, command: parseJsonAction(obj.action) };
    } catch {
      /* fall through to raw-text fallback */
    }
  }
  const text = raw.replace(/```(?:json)?/g, "").trim();
  return { reply: text || "…", facts: [], goal: null, command: null };
}

export interface ChatResult extends ChatReply {
  twinId: string;
  twinName: string;
  /** the owner order now in force (null = living autonomously) */
  order: OwnerOrder | null;
  /** talk_to: the villager the twin walks over to */
  targetTwinId: string | null;
  /** true when the twin's state changed and every client should refresh */
  worldChanged: boolean;
}

/** Full TALK phase: owner message in → twin reply out, facts remembered, goals updated, commands EXECUTED. */
export async function chatWithTwin(
  userId: string,
  message: string,
  /** the player's AI; null = none set up yet (simple orders still work) */
  llm: LlmClient | null,
  dbOverride?: DB,
  now: () => Date = () => new Date()
): Promise<ChatResult> {
  const text = (message ?? "").trim().slice(0, 800);
  if (!userId) throw new Error("userId is required");
  if (!text) throw new Error("message is required");

  const db = dbOverride ?? getDb();
  const twinRepo = new DrizzleTwinRepository(db);
  const memRepo = new DrizzleMemoryRepository(db);
  const chatRepo = new DrizzleChatRepository(db);

  const all = await twinRepo.listAll();
  const twin = all.find((t) => t.ownerUserId === userId);
  if (!twin) throw new Error("no twin for this user");
  const others = all.filter((t) => t.id !== twin.id);
  const villagerNames = others.map((t) => t.name);

  const relRepo = new DrizzleRelationshipRepository(db);
  const [history, memories, myRels] = await Promise.all([
    chatRepo.recent(twin.id, HISTORY_TURNS),
    memRepo.recent(twin.id, 12),
    relRepo.listFrom(twin.id)
  ]);
  const feelingByTwinId = new Map(myRels.filter((r) => r.score !== 0).map((r) => [r.toTwinId, labelFor(r.score) as string]));
  const ctx: ChatContext = {
    history,
    villageMemories: memories.filter((m) => m.kind !== OWNER_FACT_KIND).slice(0, 6),
    ownerFacts: memories.filter((m) => m.kind === OWNER_FACT_KIND).map((m) => m.content).slice(0, 8),
    villagers: others.map((t) => ({ name: t.name, zone: t.locationZone, feeling: feelingByTwinId.get(t.id) })),
    myZone: twin.locationZone
  };

  let parsed: ChatReply = { reply: "", facts: [], goal: null, command: null };
  // a plain question is only talk: no action tools, and nothing the model called counts
  const question = isPlainQuestion(text);
  if (llm) {
    const tools = buildChatTools(villagerNames).filter((t) => !question || t.name === "just_talk" || t.name === "remember_fact");
    try {
      parsed = llm.generateWithTools
        ? parseToolTurn(await llm.generateWithTools(buildChatToolPrompt(twin, ctx, text), tools), villagerNames)
        : parseChatReply(await llm.generate(buildChatPrompt(twin, ctx, text)));
    } catch (e) {
      console.error("twin chat LLM call failed:", e);
    }
  }

  // Safety net: if the owner clearly gave an order but the model forgot to act, act anyway.
  let command = question ? null : parsed.command ?? parseCommand(text, villagerNames);
  parsed.reply = spokenReply(twin.name, parsed.reply, command !== null);
  // the model said "cook" but not what: the owner's own words may name the dish ("cook me a steak")
  if (command?.type === "act" && findAction(command.action)?.id === "cook" && !command.dish) {
    const dish = dishFromWords(text, villagerNames);
    if (dish) command = { ...command, dish };
  }

  let updated = twin;
  if (parsed.goal) {
    updated = { ...updated, goals: [parsed.goal, ...updated.goals.filter((g) => g !== parsed.goal)].slice(0, MAX_GOALS) };
  }

  // ---- execute the command: the twin ACTUALLY does what it was told ----
  let worldChanged = false;
  let targetTwinId: string | null = null;
  let refusal: string | undefined;
  /** what the twin must say no matter what the model said (too tired, a declined invitation) */
  let forcedReply: string | undefined;
  if (command) {
    // touch needs consent: how does each villager feel about this twin?
    const feelingTowardMe = new Map((await relRepo.listAll()).filter((r) => r.toTwinId === twin.id).map((r) => [r.fromTwinId, r.score]));
    const applied = applyCommand(updated, command, all, now(), (id) => feelingTowardMe.get(id) ?? 0);
    refusal = applied.refusal;
    forcedReply = applied.reply;
    if (applied.changed) {
      clearQueuedSteps(twin.id); // the owner's word replaces the twin's own plan
      updated = applied.twin;
      targetTwinId = applied.target?.id ?? null;
      worldChanged = true;
      const order = updated.order;
      if (order) {
        await memRepo.append({
          id: randomUUID(), twinId: twin.id, kind: "order",
          content: `${twin.name}: ${order.label.toLowerCase()}.`,
          importance: 1, createdAt: now().toISOString()
        });
      }
      if (order?.kind === "act" && order.action && applied.target) {
        if (placeOf(order.action.place)) await bringAlong(updated, applied.target, order, twinRepo, relRepo, memRepo, now());
        else await recordSocialAction(twin, applied.target, order.action, relRepo, memRepo, now());
      }
      if (order?.action && applied.declinedBy) {
        const no = applied.declinedBy;
        forcedReply = `${no.name} doesn't want to come — I'll ${order.action.label} on my own.`;
        await relRepo.applyDelta(twin.id, no.id, -2);
        const line = `${no.name} said no when ${twin.name} asked them to ${order.action.label} together.`;
        for (const twinId of [twin.id, no.id]) {
          await memRepo.append({ id: randomUUID(), twinId, kind: "act", content: line, importance: 1, createdAt: now().toISOString() });
        }
      }
    }
  }

  const reply = forcedReply
    ? forcedReply
    : refusal
    ? `Hmm… ${refusal}.`
    : parsed.reply ||
      (command
        ? commandAck(twin.name, ackFor(command, updated.order))
        : llm
          ? `${twin.name} looks up, distracted by village drama — say that again?`
          : "I need an AI brain to really talk — choose one in ⚙️ Settings. I can still follow simple orders like “go to the café”.");

  await chatRepo.append(twin.id, "owner", text);
  await chatRepo.append(twin.id, "twin", reply);

  for (const fact of parsed.facts) {
    await memRepo.append({
      id: randomUUID(),
      twinId: twin.id,
      kind: OWNER_FACT_KIND,
      content: fact,
      importance: 3,
      createdAt: now().toISOString()
    });
  }

  if (updated !== twin) await twinRepo.save(updated);

  return {
    reply,
    facts: parsed.facts,
    goal: parsed.goal,
    command,
    twinId: twin.id,
    twinName: twin.name,
    order: updated.order ?? null,
    targetTwinId,
    worldChanged
  };
}

/** Touch changes feelings: an accepted hug brings two twins closer, a refusal stings. Both remember it. */
async function recordSocialAction(
  actor: Twin,
  target: Twin,
  action: PerformedAction,
  relRepo: DrizzleRelationshipRepository,
  memRepo: DrizzleMemoryRepository,
  at: Date
): Promise<void> {
  const line = action.refused
    ? `${actor.name} tried to ${action.label} ${target.name}, but ${target.name} said no.`
    : `${actor.name} and ${target.name} shared a ${action.label}.`;
  if (action.refused) {
    await relRepo.applyDelta(actor.id, target.id, -3);
  } else {
    await relRepo.applyDelta(actor.id, target.id, 3);
    await relRepo.applyDelta(target.id, actor.id, 4);
  }
  for (const twinId of [actor.id, target.id]) {
    await memRepo.append({ id: randomUUID(), twinId, kind: "act", content: line, importance: 2, createdAt: at.toISOString() });
  }
}

/** The ack names what is really cooking (a dish the twin picked itself, too). */
function ackFor(command: TwinCommand, order: OwnerOrder | null | undefined): TwinCommand {
  const dish = order?.action?.dish;
  return command.type === "act" && dish && !command.dish ? { ...command, dish } : command;
}

/** "Take Sena to the cinema" / "cook pasta with Sena": the partner agreed and comes along — same activity (same dish), same place. */
async function bringAlong(
  actor: Twin,
  partner: Twin,
  order: OwnerOrder,
  twinRepo: DrizzleTwinRepository,
  relRepo: DrizzleRelationshipRepository,
  memRepo: DrizzleMemoryRepository,
  at: Date
): Promise<void> {
  const action = order.action!;
  clearQueuedSteps(partner.id);
  await twinRepo.save({
    ...settled(partner, at),
    locationZone: order.zone,
    order: {
      ...order, auto: true, targetName: actor.name,
      ...orderEnergy(staminaOf(partner, at), action, order.zone),
      label: `${action.label} with ${actor.name}`,
      action: { ...action, targetName: actor.name, refused: false }
    }
  });
  await relRepo.applyDelta(actor.id, partner.id, 2);
  await relRepo.applyDelta(partner.id, actor.id, 2);
  const line = `${actor.name} and ${partner.name} went to ${action.label} together.`;
  for (const twinId of [actor.id, partner.id]) {
    await memRepo.append({ id: randomUUID(), twinId, kind: "act", content: line, importance: 2, createdAt: at.toISOString() });
  }
}

/** "Let it roam": clear the owner order. Returns false when there was nothing to clear. */
export async function releaseTwin(userId: string, dbOverride?: DB): Promise<boolean> {
  if (!userId) return false;
  const repo = new DrizzleTwinRepository(dbOverride ?? getDb());
  const twin = (await repo.listAll()).find((t) => t.ownerUserId === userId);
  if (!twin?.order) return false;
  await repo.save({ ...settled(twin, new Date()), order: null });
  return true;
}

/** Chat history for the UI. */
export async function chatHistory(userId: string, dbOverride?: DB): Promise<ChatMessage[]> {
  if (!userId) return [];
  const db = dbOverride ?? getDb();
  const twin = (await new DrizzleTwinRepository(db).listAll()).find((t) => t.ownerUserId === userId);
  if (!twin) return [];
  return new DrizzleChatRepository(db).recent(twin.id, 30);
}
