import type { DB } from "../db/client.js";
import { getDb } from "../db/appDb.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleChatRepository } from "../db/chatRepository.js";
import type { TalkRegistry } from "../sim/talkRegistry.js";
import { parseCommand } from "./commands.js";
import type { ChatResult } from "./twinChat.js";

/** What the twin answers to a whisper (no AI call: the hint goes into its next line). */
export const WHISPER_REPLY = "🤫 Got it.";

/**
 * During a live persuasion the chat box is "Whisper to <twin>…": a hint goes
 * into the twin's next line. A real order ("go to the gym") ends the talk and
 * is handled as a normal chat (returns null), as is any message outside a talk.
 */
export async function whisperToTwin(userId: string, text: string, registry: TalkRegistry, dbOverride?: DB): Promise<ChatResult | null> {
  const hint = text.trim().slice(0, 300);
  if (!userId || !hint) return null;
  const db = dbOverride ?? getDb();
  const all = await new DrizzleTwinRepository(db).listAll();
  const twin = all.find((t) => t.ownerUserId === userId);
  if (!twin) return null;
  const talk = registry.activeFor(twin.id);
  if (!talk || talk.stopped) return null; // stopped: it takes no more hints

  if (parseCommand(hint, all.filter((t) => t.id !== twin.id).map((t) => t.name))) {
    registry.stop(talk.id); // a new order always wins
    return null;
  }

  registry.whisper(talk.id, hint);
  const chat = new DrizzleChatRepository(db);
  await chat.append(twin.id, "owner", hint);
  await chat.append(twin.id, "twin", WHISPER_REPLY);
  return {
    reply: WHISPER_REPLY, facts: [], goal: null, command: null,
    twinId: twin.id, twinName: twin.name, order: twin.order ?? null, targetTwinId: null, worldChanged: false
  };
}
