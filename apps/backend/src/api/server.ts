import "dotenv/config";
import http from "node:http";
import express, { type Response } from "express";
import cors from "cors";
import { Server as IOServer } from "socket.io";
import { MAIN_MIX, MOMENT_MIX, isMainTwin, outcomeLine, pickWeighted, type InvitationView, type LlmClient, type VillageSettings } from "@aivillage/shared";
import { runDay, type DayResult } from "../sim/runDay.js";
import { leaveTogether } from "../sim/together.js";
import { startWorldClock } from "../sim/worldClock.js";
import { startNextStepLoop } from "../sim/nextStepLoop.js";
import { chatWithTwin, chatHistory, releaseTwin } from "../chat/twinChat.js";
import { endTalkOrder, runPlainTalk, talkOf, TalkScheduler, type PendingTalk } from "../sim/orderedTalk.js";
import { TalkRegistry } from "../sim/talkRegistry.js";
import { runPersuasion } from "../sim/persuasion.js";
import { InvitationBox, applyInvitationAnswer, mainCanBeInvited, startInvitation } from "../sim/invitations.js";
import { endWalk, runMainMoment, runOthersMoment, sendToTalk, type MomentDeps } from "../sim/moments.js";
import { claimTwins, releaseTwins } from "../sim/twinLocks.js";
import { whisperToTwin } from "../chat/whisper.js";
import { arrive } from "../sim/arrival.js";
import { DrizzleTwinRepository } from "../db/twinRepository.js";
import { DrizzleSettingsRepository, maskKey } from "../db/settingsRepository.js";
import { buildWorldState } from "./worldState.js";
import { ownerPanel } from "./onboard.js";
import { twinDetail } from "./twinDetail.js";
import { listConversations } from "./conversations.js";
import { DrizzleApprovalRepository } from "../db/approvalRepository.js";
import { getDb } from "../db/appDb.js";
import {
  ensureLocalOwner, villageInfo, createTwin, updateTwin, activateTwin, deactivateTwin, deleteTwin, deleteAllTwins, removeFamily, savePoses, setFamily, VillageError
} from "../village/village.js";
import { loadClock, setVillageSpeed } from "../village/speed.js";
import { ensureTables } from "../db/ensureTables.js";
import { generateVillagers } from "../village/randomVillagers.js";
import { VillageAi, toAiSettings } from "../village/aiRuntime.js";
import { testConnection, listModels } from "../agent/providers/factory.js";
import { PROVIDERS } from "../agent/providers/types.js";
import { MAX_TWINS } from "@aivillage/shared";

const app = express();
app.use(cors());
// text/plain too: the browser's closing-tab beacon (PUT/POST /api/poses) sends JSON as text
app.use(express.json({ type: ["application/json", "text/plain"] }));

const server = http.createServer(app);
const io = new IOServer(server, { cors: { origin: "*" } });

const settingsRepo = () => new DrizzleSettingsRepository(getDb());
/** The player's own AI (Settings page). */
const ai = new VillageAi(() => settingsRepo().get());

io.on("connection", async (socket) => {
  // Send the current world to a newly-connected client immediately.
  socket.emit("world", await buildWorldState());
});

const emitWorld = async () => io.emit("world", await buildWorldState());
/** is any browser showing the village right now? No AI work otherwise. */
const isWatched = () => io.engine.clientsCount > 0;
/** Show a drama beat; twins that agreed to do something in it go once it has been read. */
function showDay({ frames, agreed }: DayResult): void {
  if (frames.length > 0) io.emit("day", { frames });
  for (const plan of agreed) void leaveTogether(plan, { db: getDb(), emitWorld }).catch((e) => console.error("going together failed:", e));
}

// ---- live talks (persuasions) and the invitation card ----
const registry = new TalkRegistry();
const inTalk = (twinId: string) => registry.activeFor(twinId) !== null;
/** One card at a time above the chat, pushed live; a decided card changed the world. */
const box = new InvitationBox((v) => {
  io.emit("invitation", v);
  if (!v?.decided) return;
  // my twin joins: whatever talk it was walking to (or in) gives way to the invitation
  if (v.kind === "invite" && v.decided.answer === "yes") void stopMyTwinsTalks().catch(() => {});
  void emitWorld().catch(() => {});
});
/** A card is showing and waits for an answer. */
const cardShowing = () => {
  const v = box.current();
  return Boolean(v && !v.decided);
};
/** "persuade" cards → the live talk they answer */
const cardTalk = new Map<string, string>();

/** Map known errors to HTTP codes; everything else is a 500. */
function fail(res: Response, e: unknown): void {
  if (e instanceof VillageError) {
    res.status(e.code === "not_found" ? 404 : e.code === "limit" ? 409 : 400).json({ error: e.message, code: e.code });
    return;
  }
  res.status(500).json({ error: (e as Error).message });
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/world", async (_req, res) => {
  try {
    res.json(await buildWorldState());
  } catch (e) {
    fail(res, e);
  }
});

// ---- the local village: owner, twins, setup state ----

app.get("/api/village", async (_req, res) => {
  try {
    res.json(await villageInfo(getDb()));
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/twins", async (req, res) => {
  try {
    const b = req.body ?? {};
    const twin = await createTwin(getDb(), {
      name: b.name, appearance: b.appearance, role: b.role === "main" ? "main" : "villager",
      personality: typeof b.personality === "string" ? b.personality : undefined,
      goal: typeof b.goal === "string" ? b.goal : undefined
    });
    res.json(twin);
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

app.patch("/api/twins/:id", async (req, res) => {
  try {
    const b = req.body ?? {};
    res.json(await updateTwin(getDb(), req.params.id, { name: b.name, appearance: b.appearance, traits: b.traits, goals: b.goals }));
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/twins/:id/activate", async (req, res) => {
  try {
    res.json(await activateTwin(getDb(), req.params.id));
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/twins/:id/deactivate", async (req, res) => {
  try {
    res.json(await deactivateTwin(getDb(), req.params.id));
    talks.cancel(req.params.id);
    stopTalk(req.params.id);
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

app.delete("/api/twins/:id", async (req, res) => {
  try {
    await deleteTwin(getDb(), req.params.id);
    talks.cancel(req.params.id);
    stopTalk(req.params.id);
    res.json({ deleted: true });
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

// "Remove all twins": an empty village for a new start. Its own path, so a delete without an id can never do this.
app.post("/api/village/clear", async (_req, res) => {
  try {
    talks.cancelAll();
    registry.stopAll();
    const removed = await deleteAllTwins(getDb());
    cardTalk.clear();
    box.clear();
    res.json({ removed });
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

// Family: {twinId, relativeId, role, back} = what the twin is to the relative, and the relative to the twin.
app.put("/api/family", async (req, res) => {
  try {
    const b = req.body ?? {};
    await setFamily(getDb(), { twinId: String(b.twinId ?? ""), relativeId: String(b.relativeId ?? ""), role: b.role, back: b.back });
    res.json({ saved: true });
  } catch (e) {
    fail(res, e);
  }
});

app.delete("/api/family/:twinId/:relativeId", async (req, res) => {
  try {
    await removeFamily(getDb(), req.params.twinId, req.params.relativeId);
    res.json({ removed: true });
  } catch (e) {
    fail(res, e);
  }
});

// How fast the village lives: {speed: 1 | 1.25 | 1.5}. Every open page follows.
app.put("/api/speed", async (req, res) => {
  try {
    res.json(await setVillageSpeed(getDb(), req.body?.speed, new Date()));
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

// "Fill with random villagers" up to the village limit.
app.post("/api/villagers/random", async (req, res) => {
  try {
    const db = getDb();
    const living = await new DrizzleTwinRepository(db).listAll();
    const room = MAX_TWINS - living.length;
    const wanted = Math.min(room, Math.max(1, Number(req.body?.count ?? room) || room));
    const everyone = await new DrizzleTwinRepository(db).listEverything();
    const newcomers = await generateVillagers(wanted, await ai.llm(), everyone.map((t) => t.name));
    const created = [];
    for (const v of newcomers) created.push(await createTwin(db, v));
    res.json({ created });
    await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

// The browser saves where everyone is, so the village resumes exactly there.
const savePosesRoute: express.RequestHandler = async (req, res) => {
  try {
    await savePoses(getDb(), Array.isArray(req.body?.poses) ? req.body.poses : []);
    res.json({ saved: true });
  } catch (e) {
    fail(res, e);
  }
};
app.put("/api/poses", savePosesRoute);
app.post("/api/poses", savePosesRoute); // navigator.sendBeacon can only POST

// Inspector: any villager's public profile (?viewer=<userId> marks the viewer's own twin).
app.get("/api/twins/:id", async (req, res) => {
  try {
    const detail = await twinDetail(req.params.id, req.query.viewer ? String(req.query.viewer) : null);
    if (!detail) {
      res.status(404).json({ error: "no such twin" });
      return;
    }
    res.json(detail);
  } catch (e) {
    fail(res, e);
  }
});

// ---- settings: the player's own AI ----

/** Settings from a request body; a missing apiKey keeps the saved one. */
async function settingsFrom(body: Record<string, unknown>): Promise<VillageSettings> {
  const saved = await settingsRepo().get();
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const provider = str(body.provider) ?? saved?.provider ?? "openrouter";
  const info = PROVIDERS.find((p) => p.id === provider);
  if (!info) throw new VillageError("invalid", `unknown AI provider "${provider}"`);
  const chattiness = ["calm", "normal", "busy"].includes(String(body.chattiness)) ? (body.chattiness as VillageSettings["chattiness"]) : saved?.chattiness ?? "calm";
  return {
    provider,
    model: str(body.model) ?? (saved?.provider === provider ? saved.model : info.defaultModel),
    apiKey: body.apiKey === undefined ? (saved?.provider === provider ? saved.apiKey : null) : str(body.apiKey),
    baseUrl: str(body.baseUrl),
    chattiness
  };
}

app.get("/api/settings", async (_req, res) => {
  try {
    const s = await settingsRepo().get();
    res.json({
      settings: s ? { provider: s.provider, model: s.model, baseUrl: s.baseUrl, chattiness: s.chattiness, keyHint: maskKey(s.apiKey) } : null,
      providers: PROVIDERS
    });
  } catch (e) {
    fail(res, e);
  }
});

app.put("/api/settings", async (req, res) => {
  try {
    const s = await settingsFrom(req.body ?? {});
    await settingsRepo().save(s);
    res.json({ saved: true, keyHint: maskKey(s.apiKey) });
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/settings/test", async (req, res) => {
  try {
    res.json(await testConnection(toAiSettings(await settingsFrom(req.body ?? {}))));
  } catch (e) {
    fail(res, e);
  }
});

app.post("/api/settings/models", async (req, res) => {
  try {
    res.json({ models: await listModels(toAiSettings(await settingsFrom(req.body ?? {}))) });
  } catch (e) {
    fail(res, e);
  }
});

// Owner panel: my twin + its recent life + my pending approvals.
app.get("/api/me", async (req, res) => {
  try {
    res.json(await ownerPanel(String(req.query.userId ?? "")));
  } catch (e) {
    fail(res, e);
  }
});

// Resolve an approval: {approve: true|false}. Approving immediately sends the
// twin off on a short catch-up run (only that twin moves) so the owner SEES
// their decision take effect.
app.post("/api/approvals/:id/resolve", async (req, res) => {
  try {
    const updated = await new DrizzleApprovalRepository(getDb()).resolve(req.params.id, Boolean(req.body?.approve));
    if (!updated) {
      res.status(404).json({ error: "not found or already resolved" });
      return;
    }
    res.json(updated);
    const llm = await ai.llm();
    if (updated.status === "approved" && llm) {
      void (async () => {
        try {
          showDay(await runDay(llm, { onlyTwinId: updated.twinId, beats: 1 }));
        } catch (e) {
          console.error("catch-up run failed:", e);
        }
      })();
    }
  } catch (e) {
    fail(res, e);
  }
});

// ---- TALK: chat with your active main twin ----
// When a chat teaches the twin something (a fact or a new goal), it immediately
// takes one beat in the village — the owner SEES their words become action.
const lastReactionAt = new Map<string, number>();
const REACTION_COOLDOWN_MS = 45_000;
/** "talk to Ravi": the conversation starts when the twin arrives (client reports it). */
const talks = new TalkScheduler((twinId, talk) => {
  void (async () => {
    const llm = await ai.llm();
    if (!llm || !isWatched()) {
      await endTalkOrder(getDb(), twinId, new Date()); // no talk: the walk over is over
      await emitWorld();
      return;
    }
    if (talk.kind === "persuade") return persuade(twinId, talk, llm);
    await runPlainTalk(twinId, talk.targetId, { db: getDb(), llm, emitWorld, emitFrames: (frames) => io.emit("day", { frames }) });
  })().catch((e) => console.error("talk failed:", e));
});

/**
 * A live persuasion: lines go out one chunk at a time ("talk_lines"). When
 * another twin is talking the player's twin into something, the player answers
 * with the card; no answer → the twin decides itself inside the talk.
 */
async function persuade(persuaderId: string, talk: PendingTalk, llm: LlmClient): Promise<void> {
  const all = await new DrizzleTwinRepository(getDb()).listAll();
  const persuader = all.find((t) => t.id === persuaderId);
  if (!persuader) return;
  if (talk.ownerDecides) {
    // checked again on arrival: meanwhile my twin may follow my order, sleep, cook or talk to someone else
    const mine = all.find((t) => t.id === talk.targetId);
    if (!mine || !mainCanBeInvited(mine, new Date(), inTalk(mine.id))) {
      await endWalk(getDb(), persuaderId, new Date());
      await emitWorld();
      return;
    }
  }
  let cardId: string | null = null;
  const result = await runPersuasion(
    {
      persuaderId, targetId: talk.targetId, goal: talk.goal ?? null, groupIds: talk.groupIds ?? [],
      context: talk.context ?? null, ownerDecides: Boolean(talk.ownerDecides)
    },
    {
      db: getDb(), llm, registry, isWatched, emitWorld,
      emitLines: (e) => io.emit("talk_lines", e),
      emitState: (e) => io.emit("talk_state", e),
      onFirstChunk: (c, goal) => {
        if (!c.ownerDecides) return;
        if (cardShowing()) {
          c.ownerDecides = false; // another card is up: my twin answers for itself, no waiting
          return;
        }
        const card = box.open(
          {
            kind: "persuade", fromTwinIds: [persuader.id], fromNames: [persuader.name], zone: null, action: null,
            text: goal ? `${persuader.name}: "${goal}" — agree?` : `${persuader.name} wants to talk you into something — agree?`
          },
          () => {} // no answer: the twin answers for itself as the talk goes on
        );
        cardId = card.id;
        cardTalk.set(card.id, c.id);
      }
    }
  );
  if (cardId) {
    cardTalk.delete(cardId);
    const shown = box.current();
    if (result && shown?.id === cardId && !shown.decided) {
      const target = (await new DrizzleTwinRepository(getDb()).listAll()).find((t) => t.id === talk.targetId);
      const yes = result.outcome === "yes" || result.outcome === "condition";
      box.decide(cardId, { by: "twin", answer: yes ? "yes" : "no", text: outcomeLine(target?.name ?? "Your twin", result.outcome, null) });
    }
  }
}

/** My twin said yes to an invitation: a talk it was walking to, or is in, gives way. */
async function stopMyTwinsTalks(): Promise<void> {
  const main = (await new DrizzleTwinRepository(getDb()).listAll()).find(isMainTwin);
  if (!main) return;
  talks.cancel(main.id);
  stopTalk(main.id);
}

/** Stop a live talk of this twin (a new order always wins). */
function stopTalk(twinId: string): void {
  const live = registry.activeFor(twinId);
  if (live) registry.stop(live.id);
}

app.post("/api/chat", async (req, res) => {
  try {
    const userId = String(req.body?.userId ?? "");
    const message = String(req.body?.message ?? "");
    // during a live persuasion the chat box whispers (no AI call); a real order ends the talk
    const whispered = await whisperToTwin(userId, message, registry);
    if (whispered) {
      res.json(whispered);
      return;
    }
    const llm = await ai.llm();
    const result = await chatWithTwin(userId, message, llm);
    res.json(result);
    if (result.command) stopTalk(result.twinId);
    // The twin ACTED from the conversation (e.g. walked to the Lawn) — show it.
    if (result.worldChanged) await emitWorld();
    if (result.targetTwinId && result.order?.kind === "talk_to") {
      talks.schedule(result.twinId, talkOf(result.order, result.targetTwinId));
    } else if (result.command) talks.cancel(result.twinId); // a newer order replaces a pending talk
    const learned = result.facts.length > 0 || result.goal !== null;
    const cooledDown = Date.now() - (lastReactionAt.get(result.twinId) ?? 0) > REACTION_COOLDOWN_MS;
    // A command already gave the owner visible action — no extra autonomous beat on top.
    if (llm && learned && cooledDown && !result.command) {
      lastReactionAt.set(result.twinId, Date.now());
      void (async () => {
        try {
          showDay(await runDay(llm, { onlyTwinId: result.twinId, beats: 1 }));
        } catch (e) {
          console.error("chat reaction beat failed:", e);
        }
      })();
    }
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

// "Let it roam": end the owner's order so the twin lives on its own again.
app.post("/api/order/release", async (req, res) => {
  try {
    const userId = String(req.body?.userId ?? "");
    const released = await releaseTwin(userId);
    res.json({ released });
    const mine = (await new DrizzleTwinRepository(getDb()).listAll()).find((t) => t.ownerUserId === userId);
    if (mine) {
      talks.cancel(mine.id);
      stopTalk(mine.id);
    }
    if (released) await emitWorld();
  } catch (e) {
    fail(res, e);
  }
});

// A client saw a twin arrive where its order sent it: energy starts changing now
// (one point at a time), and for the owner's twin a waiting "talk to X" starts.
app.post("/api/order/arrived", async (req, res) => {
  try {
    const repo = new DrizzleTwinRepository(getDb());
    const all = await repo.listAll();
    const twinId = String(req.body?.twinId ?? "");
    const issuedAt = String(req.body?.issuedAt ?? "");
    const twin = twinId ? all.find((t) => t.id === twinId) : undefined;
    const updated = twin && issuedAt ? arrive(twin, issuedAt, new Date()) : null;
    if (updated) {
      await repo.save(updated);
      await emitWorld();
    }
    const userId = String(req.body?.userId ?? "");
    const mine = userId ? all.find((t) => t.ownerUserId === userId) : undefined;
    // a waiting talk starts the moment its twin gets there (any twin: village moments too)
    const started = (twin ? talks.arrived(twin.id) : false) || (mine && mine.id !== twin?.id ? talks.arrived(mine.id) : false);
    res.json({ recorded: Boolean(updated), started });
  } catch (e) {
    fail(res, e);
  }
});

app.get("/api/chat", async (req, res) => {
  try {
    res.json({ messages: await chatHistory(String(req.query.userId ?? "")) });
  } catch (e) {
    fail(res, e);
  }
});

// ---- the invitation card ----

app.get("/api/invitation", (_req, res) => {
  res.json(box.current());
});

// Answer the card: {answer: "yes" | "no"} or {words: "<your own answer>"}. Your click is your newest word.
app.post("/api/invitations/:id/answer", async (req, res) => {
  try {
    const card = box.current();
    if (!card || card.id !== req.params.id || card.decided) {
      res.status(404).json({ error: "no such card, or it is already decided" });
      return;
    }
    const words = typeof req.body?.words === "string" ? req.body.words.trim().slice(0, 300) : "";
    const answer = req.body?.answer === "yes" ? "yes" : req.body?.answer === "no" ? "no" : null;
    if (!words && !answer) {
      res.status(400).json({ error: "answer yes or no, or in your own words" });
      return;
    }
    const decided: NonNullable<InvitationView["decided"]> = { by: "you", answer: words ? "words" : answer!, text: words || (answer === "yes" ? "Yes" : "No") };

    if (card.kind === "persuade") {
      const talkId = cardTalk.get(card.id);
      if (talkId) registry.answer(talkId, words ? { kind: "words", text: words } : { kind: answer! });
      box.decide(card.id, decided);
      res.json({ ok: true });
      return;
    }

    // an invitation: decided first, so the twin's own answer can't land on top of it
    box.decide(card.id, decided);
    res.json({ ok: true });
    const db = getDb();
    const now = new Date();
    if (!words) {
      box.retext(card.id, await applyInvitationAnswer(db, card, answer === "yes", now)); // what it did, e.g. "Sena left the village"
      await emitWorld();
      return;
    }
    // your own words: your twin goes over and says it, live
    const all = await new DrizzleTwinRepository(db).listAll();
    const main = all.find(isMainTwin);
    const inviters = card.fromTwinIds.flatMap((id) => all.find((t) => t.id === id) ?? []);
    if (!main || inviters.length === 0) {
      box.retext(card.id, `${card.fromNames.join(" and ")} left the village`);
      return;
    }
    talks.cancel(main.id);
    stopTalk(main.id);
    await sendToTalk(db, main, inviters[0], {
      targetId: inviters[0].id, kind: "persuade", goal: words, groupIds: inviters.slice(1).map((t) => t.id), context: card.text
    }, talks, now);
    await emitWorld();
  } catch (e) {
    if (!res.headersSent) fail(res, e);
    else console.error("answering the card failed:", e);
  }
});

// Talks tab: past twin conversations, newest first (?limit=50 max 200, ?before=<iso> for older ones).
app.get("/api/conversations", async (req, res) => {
  try {
    res.json(await listConversations({ limit: req.query.limit, before: req.query.before }));
  } catch (e) {
    fail(res, e);
  }
});

const PORT = Number(process.env.PORT ?? 4000);

ensureTables(getDb())
  .then(() => loadClock(getDb()))
  .then(() => ensureLocalOwner(getDb()))
  .then(async () => {
    const living = (await new DrizzleTwinRepository(getDb()).listAll()).length;
    console.log(`AiVillage: ${living} twins living in the village`);
    // "My twin first": a village set up before calm became the default is switched to calm, once.
    if (await settingsRepo().ensureCalmOnce()) console.log("AiVillage: chattiness set to calm (the new default)");
    // The village lives while someone watches; closing the app pauses it.
    startWorldClock({
      isWatched,
      getLlm: () => ai.llm(),
      getChattiness: () => ai.chattiness(),
      runMoment: async (side, llm) => {
        const db = getDb();
        const now = () => new Date();
        const d: MomentDeps = {
          db, llm, now, random: Math.random, talks, inTalk,
          invitations: {
            canOpen: () => box.canOpen(),
            showing: cardShowing,
            mainInvitable: (main) => mainCanBeInvited(main, now(), inTalk(main.id)),
            start: async () => {
              const opened = await startInvitation(box, { db, llm, now, random: Math.random, inTalk, isWatched });
              if (opened) await emitWorld(); // the inviters set off
              return opened;
            }
          },
          runBeat: async (ids, nudgeBigMove) => {
            claimTwins(ids); // the next-step loop leaves them alone meanwhile
            try {
              showDay(await runDay(llm, { onlyTwinIds: ids, beats: 1, nudgeBigMove }));
            } finally {
              releaseTwins(ids);
            }
          }
        };
        const done = side === "others"
          ? await runOthersMoment(pickWeighted(MOMENT_MIX, Math.random), d)
          : await runMainMoment(pickWeighted(MAIN_MIX, Math.random), d);
        if (done && done !== "bigmove" && done !== "beat") await emitWorld(); // someone is walking over
      }
    });
    // Each twin that finishes an activity takes the next one from its plan (O13, to-do list mode).
    startNextStepLoop({
      emitWorld,
      isWatched,
      getLlm: () => ai.llm(),
      getChattiness: () => ai.chattiness(),
      onTalk: (twinId, talk) => talks.schedule(twinId, talk)
    });
    server.listen(PORT, () => console.log(`AiVillage API + Socket.IO → http://localhost:${PORT}`));
  })
  .catch((e) => {
    console.error("startup failed:", e);
    process.exit(1);
  });
