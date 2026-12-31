# "My twin first" + Real-Life Invitations and Persuasion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the village's AI use to ~¼ by giving the player's own twin full AI and the others rule-based days plus AI "moments"; add live invitations to the player's twin (C), live line-by-line persuasions with whispers (D), and make the twin speak as the player himself, never "my owner" (E).

**Architecture:** Shared contracts first (cost model, talk/invitation types, caption timing). The world clock stops running AI beats for picked actors and instead fires two timers: an "others" moment and a "main twin" moment, each every 2–5 min at calm. Moments send a twin walking to another (auto `talk_to` order + the existing `TalkScheduler`); on arrival a plain talk (`talkOnArrival`) or a persuasion (new engine, chunked AI calls, lines pushed live over the socket) runs. Invitations live in an in-memory one-card box pushed over the socket; a free-text answer becomes a persuasion. All new state is in memory (a server restart just drops a card or a talk).

**Tech Stack:** pnpm monorepo · TypeScript strict · vitest (TDD) · Express + Socket.IO + drizzle/Postgres · Next 14 + React Three Fiber 8.

**Spec:** `docs/superpowers/specs/2026-10-20-my-twin-first-real-life-design.md`

## Global Constraints

- No AI call while no tab is watching (`isWatched()` false): timers freeze, a running persuasion stops before its next call.
- Moment pace: calm 2–5 min, normal 1–3 min, busy 30 s–2 min (uniform random). Others' mix: 40% conversation, 30% persuasion, 20% invitation to the main twin, 10% big move.
- Main twin = `role === "main"` with an `ownerUserId`. Only it plans its to-do list with AI; every other twin uses `ruleNextStep`.
- Cost target: `callsPerHour("calm")` between 50 and 65; ≈ $2/month at 4 h/day with Claude Haiku ($0.10 / $0.50 per M tokens).
- Card: one at a time; at least `INVITE_GAP_MS = 180_000` between cards; the twin decides itself after `INVITE_ANSWER_MS = 90_000`. No card while the main twin is asleep, under a player order, or in a talk.
- Persuasion: 2–4 lines per AI call, at most `PERSUASION_MAX_CALLS = 5` calls and `PERSUASION_MAX_MS = 180_000`; outcomes `yes | no | condition | later`.
- A started meal (an active `cook` order) always finishes: joining is queued after it. Tired (< 20) twins never start something tiring; they sleep first.
- Prompts never say "your owner", "owner asked", "owner wants", "owner must". The player's wishes are the twin's own wishes.
- Player UI wording stays: "your twin", "Needs your decision", "Join?".
- Never put API keys in code; never write test data into the player's DB; don't stop the dev servers (:4000, :3000); `db:push` only for Task 3's column.
- TDD. Done = `npx vitest run` + `npx tsc --noEmit -p .` green in packages/shared, apps/web, apps/backend.

## Review Focus

1. The player gives a real order mid-persuasion ("go to the gym") → the talk stops at once, no further AI call, the twin obeys, the saved talk ends as "later". (Task 4 `stopped` test, Task 6 whisper test.)
2. The tab closes mid-persuasion → no further AI call; the talk ends as "later" and the twins are released. (Task 4 `isWatched` test.)
3. The AI returns broken JSON in a chunk → the talk ends as "later", lines so far are saved, locks are freed. (Task 4 bad-JSON test.)
4. An inviter is deleted/deactivated while the card is open, then the player clicks Yes → no crash; the others still go, or the card closes with "<name> left the village". (Task 5 test.)
5. The player answers a card after giving an order in chat → the click is the newest word and wins; the self-decision after 90 s, though, declines if the twin is now under a player order (no AI call). (Task 5 tests.)

---

### Task 1: Shared contracts (me)

**Files:** Modify `packages/shared/src/{aiCost,world,index}.ts`; Create `packages/shared/src/{talks,captions}.ts`; Modify `apps/web/lib/hud/captions.ts` (re-export timing from shared); Tests `packages/shared/test/{aiCost,talks}.test.ts`, existing `apps/web/test/hud/captions.test.ts` stays green.

**Produces:**
- `aiCost.ts`:
  - `MOMENT_PACE: Record<Chattiness, { minMs: number; maxMs: number }>` = calm 120_000–300_000, normal 60_000–180_000, busy 30_000–120_000.
  - `type MomentKind = "conversation" | "persuasion" | "invitation" | "bigmove"`; `MOMENT_MIX: readonly (readonly [MomentKind, number])[]` = 0.4 / 0.3 / 0.2 / 0.1.
  - `type MainMomentKind = "talk" | "persuade" | "beat"`; `MAIN_MIX` = talk 0.5, persuade 0.35, beat 0.15.
  - `pickWeighted<K>(mix, random: () => number): K`; `momentDelayMs(c: Chattiness, random): number` (min + random·(max − min)).
  - `callsPerHour(c: Chattiness): number` (the `twins` parameter goes away) = round(momentsPerHour · (avg calls of MOMENT_MIX + avg calls of MAIN_MIX) + 8), where momentsPerHour = 3_600_000 / mean(minMs, maxMs); calls per kind: conversation 1, persuasion 2.5, invitation 1, bigmove 1.5, talk 1, persuade 2.5, beat 1.5; the 8 = main twin to-do planning (24 activities/h ÷ PLAN_STEPS). `hourlyCost(c, price)` follows. Remove `CHATTINESS_PACE` and `CALLS_PER_BEAT`; keep `NEXT_STEP_CAP`, `PLAN_STEPS`.
- `captions.ts`: move `CAPTION_MS_PER_CHAR`, `CAPTION_NOTICE_MS`, `CAPTION_MIN_MS`, `CAPTION_MAX_MS`, `captionMs(text)` here unchanged (the server paces persuasions with it). Web `captions.ts` re-exports them and keeps `Caption`, `CAPTION_QUEUE_MAX`, `enqueueCaptions`.
- `talks.ts`:
  - `type PersuasionOutcome = "yes" | "no" | "condition" | "later"`.
  - `interface TalkLine { twinId: string; name: string; text: string }`; socket `"talk_lines"` payload `TalkLinesEvent { talkId: string; lines: TalkLine[] }`.
  - socket `"talk_state"` payload `TalkStateEvent { talkId: string; twinIds: string[]; persuaderName: string; targetName: string; goal: string | null; ended: boolean; outcome: PersuasionOutcome | null }`.
  - socket `"invitation"` payload `InvitationView | null`: `{ id; kind: "invite" | "persuade"; fromTwinIds: string[]; fromNames: string[]; text: string; zone: string | null; action: string | null; createdAt: string; decideAt: string; decided: { by: "you" | "twin"; answer: "yes" | "no" | "words"; text: string } | null }`.
  - constants `INVITE_ANSWER_MS = 90_000`, `INVITE_GAP_MS = 180_000`, `INVITE_DECIDED_SHOW_MS = 6_000`, `PERSUASION_MAX_MS = 180_000`, `PERSUASION_MAX_CALLS = 5`.
  - `invitationText(fromNames: string[], placeName: string): string` — exact copy: 1 → "Sena is going to the cinema. Join?"; 2 → "Sena and Ravi are going to the cinema. Join?"; 3 → "Sena, Ravi and Omar are going to the cinema. Join?".
  - `outcomeLine(targetName: string, outcome: PersuasionOutcome, condition: string | null): string` — "✅ Sena said yes" / "❌ Sena said no" / "⏳ Sena: yes, after I finish my pasta" (condition text) / "🤔 Sena: maybe later".
  - `isMainTwin(t: { role?: string; ownerUserId: string | null }): boolean`.
- `world.ts`: `ConversationView.kind` += `"persuade" | "invite"` (DB column is text: no migration). `orderStatus` for a `talk_to` order with a `goal` → `🗣️ Convincing ${targetName}`.
- `orders.ts`: `TwinCommand` += `{ type: "persuade"; targetName: string; goal: string }`; `OwnerOrder.goal?: string | null` (a `talk_to` order that is a persuasion).
- Backend contracts (so helpers can work in parallel):
  - `apps/backend/src/sim/activity.ts`: `canJoinMoment(t: Twin, now: Date): boolean` — not main, not claimed, not under a non-auto active order, not `isBusyNow` (asleep, swimming…), energy ≥ `TIRED_BELOW`.
  - `apps/backend/src/sim/orderedTalk.ts`: `interface PendingTalk { targetId: string; kind: "talk" | "persuade"; goal?: string | null; groupIds?: string[]; context?: string | null; ownerDecides?: boolean }`; `TalkScheduler` becomes `new TalkScheduler(run: (actorId: string, p: PendingTalk) => void, fallbackMs = 20_000)` with `schedule(actorId: string, p: PendingTalk)`; `arrived`/`cancel` unchanged. Server call sites pass `{ targetId, kind: "talk" }`.

- [ ] **Tests first** — `orderedTalk.test.ts`: `schedule(a, {targetId: b, kind: "persuade", goal: "go to the cinema"})` → `run` gets the same `PendingTalk` on `arrived(a)`. `activity` test: `canJoinMoment` false for the main twin, an asleep twin, a player-ordered twin, a twin at energy 10. `aiCost.test.ts`: `callsPerHour("calm")` in [50, 65]; calm < normal < busy; `hourlyCost("calm", {input: 0.1, output: 0.5}) * 4 * 30` in [1.5, 3]; `momentDelayMs("calm", () => 0) === 120_000`, `(…, () => 0.999)` < 300_000; `pickWeighted(MOMENT_MIX, () => 0.1) === "conversation"`, `() => 0.95` → `"bigmove"`. `talks.test.ts`: the three `invitationText` copies above; `outcomeLine` four cases; `isMainTwin` true only with role main + owner.
- [ ] Run `cd packages/shared && npx vitest run` → new tests FAIL.
- [ ] Implement; fix callers of `CHATTINESS_PACE` / `callsPerHour(c, twins)` only by type errors (worldClock is rewritten in Task 3; for now leave it compiling by importing `MOMENT_PACE`).
- [ ] shared + web + backend tests and typecheck green.

### Task 2: "My twin is me" prompts (helper A — parallel with 3, 4, 5, 7)

**Files:** Create `apps/backend/src/agent/identity.ts`; Modify `apps/backend/src/sim/conversation.ts`, `src/agent/{planner,nextStepPlanner}.ts`, `src/chat/twinChat.ts`, `src/sim/runDay.ts` (one memory line); Tests `apps/backend/test/agent/{identity,planner,nextStepPlanner}.test.ts`, `test/sim/conversation.test.ts`, `test/chat/twinChat.test.ts`.

**Produces:** `ownLifeLines(facts: string[]): string[]` → `[]` when empty, else `["About your own life (a note that says \"Owner\" means you):", "- fact", …]`. Used by Task 4's prompt too.

Wording (exact where quoted):
- `buildConversePrompt` with a message: `${a} has something to tell ${b}: "${message}". It is ${a}'s own news or wish: ${a} says it in the first line, in their own words, and never mentions anyone asking them to. ${b} reacts to it.`
- `planner.ts`: owner-facts block → `ownLifeLines(facts)` + `Let your own life drive your gossip, plans and choices.`; big move line ends `It is a big step, so use it when it truly matters.`; `PlanContext.nudgeBigMove?: boolean` adds `Something big is brewing: if a big move truly fits how you feel about someone, choose "bigmove" now.` (used by Task 3).
- `nextStepPlanner.ts`: owner block → `ownLifeLines(ctx.ownerFacts)`.
- `twinChat.ts` `contextLines`: first line `You are ${name}, living in AiVillage, a tiny village full of friendships, rivalries and gossip. The person writing to you is the real ${name}: you are their reflection in the village. Their wishes are your wishes. In the village you never mention them, an "owner", or being told to do something.`; history labels `Real ${name}:` / `You:`; facts header via `ownLifeLines`; `The real ${name} just said: "…"`. Tool prompt: drop "Your owner is in charge of you"; keep "call the matching tool in this same turn…". `talk_to.message` description: `optional: what you want to tell them, as your own words`. `remember_fact` and the JSON prompt: facts as `a short first-person sentence about your own life ("I have a dog named Max")`.
- `chatWithTwin` order memory: `${twin.name}: ${order.label.toLowerCase()}.` (no "— the owner asked").
- `runDay` pending-approval memory (not the caption): `${name} is thinking about whether to ${kind} ${target}.`

- [ ] **Tests first**: for each of `buildConversePrompt({…, message: "dinner is ready"})`, `buildPrompt(twin, {…, ownerFacts: ["Owner has a dog"]})`, `buildNextStepPrompt(twin, ctx with ownerFacts)`, `buildChatToolPrompt`, `buildChatPrompt`: `expect(p).not.toMatch(/your owner|owner asked|owner wants|owner must|owner is in charge/i)`; chat prompts `toMatch(/Their wishes are your wishes/)`; converse prompt `toMatch(/never mentions anyone asking/)`; `ownLifeLines([])` = `[]`; `buildChatTools(["Sena"])` remember_fact description `toMatch(/first-person/)`.
- [ ] Run → FAIL; implement; backend agent/sim/chat tests green.

### Task 3: Calm default, rules for others, moment clock (me)

**Files:** Modify `apps/backend/src/db/{schema,settingsRepository}.ts`, `src/village/aiRuntime.ts`, `src/api/server.ts` (`settingsFrom` default), `src/sim/{nextStepLoop,worldClock,runDay}.ts`; Create `src/sim/moments.ts`; Tests `test/db/settingsRepository.test.ts`, `test/sim/{nextStepLoop,worldClock,moments}.test.ts`.

**Interfaces:**
- Consumes Task 1 (`MOMENT_PACE`, `MOMENT_MIX`, `MAIN_MIX`, `pickWeighted`, `momentDelayMs`, `isMainTwin`, `canJoinMoment`, `PendingTalk`, `TalkScheduler`), Task 2 (`nudgeBigMove`).
- Produces:
  - schema `village_settings.pace_version integer not null default 0`; `chattiness` default `"calm"`. `DrizzleSettingsRepository.save` always writes `paceVersion: 1`; `ensureCalmOnce(): Promise<boolean>` sets `chattiness = "calm", pace_version = 1` where `pace_version < 1`. Fallbacks `"normal"` → `"calm"` in the repository, `aiRuntime.chattiness()` and `settingsFrom`. Run `pnpm --filter @aivillage/backend db:push --verbose < /dev/null` once.
  - `nextStepLoop`: a due twin gets `kind: "plan"` only when `isMainTwin(twin)` (and budget/llm allow); every other twin `kind: "rule"` (no AI call).
  - `RunDayOptions.nudgeBigMove?: boolean` → passed to `planBeat` context.
  - `moments.ts`:
    - `MOMENT_TALK_HOLD_MS = 240_000`.
    - `sendToTalk(db: DB, actor: Twin, target: Twin, p: PendingTalk, talks: TalkScheduler, now: Date): Promise<void>` — settles energy, gives `actor` an auto `talk_to` order (zone = target's zone, label `Going to talk to ${target.name}`, holdUntil now + MOMENT_TALK_HOLD_MS), clears its queued steps, saves, `talks.schedule(actor.id, p)`.
    - `interface MomentDeps { db: DB; llm: LlmClient; now: () => Date; random: () => number; talks: TalkScheduler; invitations: { canOpen(): boolean; mainInvitable(main: Twin): boolean; start(): Promise<boolean> } /* wired to Task 5 in Task 6 */; inTalk: (twinId: string) => boolean /* Task 4 registry */; runBeat: (twinIds: string[], nudgeBigMove: boolean) => Promise<void> }`.
    - `runOthersMoment(kind: MomentKind, deps): Promise<MomentKind | null>` — conversation / persuasion: two `canJoinMoment` twins (target may also be `isSettledNow`), actor picked at random, `sendToTalk(… {kind: "talk"} | {kind: "persuade", goal: null})`; invitation: 2/3 of the time `deps.invitations.start()`, else a persuasion of the main twin (`sendToTalk(other, main, {kind: "persuade", goal: null, ownerDecides: true})`), both only when `deps.invitations.canOpen()` and `deps.invitations.mainInvitable(main)` — otherwise (or when `start()` returns false) it falls back to a conversation; bigmove: `runBeat([one canJoinMoment twin], true)`. Returns what ran, or null when nobody was free.
    - `runMainMoment(kind: MainMomentKind, deps): Promise<MainMomentKind | null>` — only when the main twin is free (no non-auto order, not busy/asleep, not in a talk, not tired for persuade); talk → `sendToTalk(main, someone, {kind: "talk"})`, preferring twins it likes; persuade → `{kind: "persuade", goal: null}`; beat → `runBeat([main.id], false)`.
  - `worldClock.ts` rewritten: `startWorldClock({ isWatched, getLlm, getChattiness, runMoment: (side: "others" | "main", llm: LlmClient, c: Chattiness) => Promise<void>, now?, random?, tickMs? = 5_000 })` → `{ stop(), tick(): Promise<void> }`. Two due times, each first set to now + `momentDelayMs`. Each tick: not watched → both due times move forward by `tickMs`; no llm → nothing; a side whose due time passed runs (one at a time per side) and gets a new due time = now + `momentDelayMs(current chattiness)`. Errors are logged, never thrown. `pickActors` and `tickIntervalMs` are removed with their tests.

- [ ] **Tests first**:
  - settings: a legacy row (`pace_version` 0, "normal") → `ensureCalmOnce()` true and chattiness "calm"; a row saved via `save({… "busy"})` → `ensureCalmOnce()` false and stays "busy"; empty table → `get()` null.
  - nextStepLoop: a villager and the main twin both due, llm spy → exactly one `generate` call (the main twin's); the villager still starts a step.
  - worldClock (fake `now`, `runMoment` spy, `random = () => 0`, calm): nothing before 120 s; "others" and "main" each run once at 120 s; unwatched for 60 s pushes both by 60 s; no llm → no call.
  - moments: `runOthersMoment("conversation")` gives the actor an auto talk_to order and schedules `{kind: "talk"}`; with only the main twin and one villager in the village, `"conversation"` returns null (no pair of non-main twins); `"invitation"` with `canOpen()` false → returns `"conversation"`; `runMainMoment("persuade")` while the main twin has a player order → null, no schedule.
- [ ] Run → FAIL; implement; `db:push`; backend tests green.

### Task 4: Live persuasion engine (helper B — parallel with 2, 5, 7)

**Files:** Create `apps/backend/src/sim/{persuasion,talkRegistry}.ts`; Tests `apps/backend/test/sim/{persuasion,talkRegistry}.test.ts`.

**Interfaces:**
- Consumes Task 1 types/constants and `captionMs`; Task 2 `ownLifeLines`; existing `claimTwins/releaseTwins`, `setQueuedSteps`, `orderEnergy`, `settled`, `staminaOf`, `isTiring`, `withDish`, `resolveAction`, repos, `DrizzleConversationRepository`.
- Produces:
  - `talkRegistry.ts`: `type TalkAnswer = { kind: "yes" } | { kind: "no" } | { kind: "words"; text: string }`; `interface TalkControl { id: string; twinIds: string[]; persuaderId: string; targetId: string; ownerDecides: boolean; whispers: string[]; answer: TalkAnswer | null; stopped: boolean }`; `class TalkRegistry { open(twinIds, persuaderId, targetId, ownerDecides): TalkControl | null` (null when any twin is already in a talk; claims the twins) `; activeFor(twinId): TalkControl | null; whisper(id, text): void; answer(id, a: TalkAnswer): void; stop(id): void; close(id): void` (releases the claims) `}`.
  - `persuasion.ts`:
    - `interface PersuasionChunk { lines: { speaker: string; text: string }[]; done: boolean; outcome: PersuasionOutcome | null; condition: string | null; goal: string | null; plan: NextStep[] | null; feeling: { toward: string; delta: number } | null; deltaAtoB: number; deltaBtoA: number; summary: string | null }`.
    - `buildPersuasionPrompt(s: { a: Twin; b: Twin; group: Twin[]; goal: string | null; context: string | null; transcript: {speaker, text}[]; whispers: { name: string; text: string }[]; answerWords: string | null; forced: "yes" | "no" | null; final: boolean; scoreAtoB; scoreBtoA; staminaB: number; doingB: string | null; ownLifeA: string[]; ownLifeB: string[] }): string` — the AI writes the next 2–4 lines; B answers from personality, feelings, energy, what B is doing, what is offered, who else comes; B may say yes / no / ask questions / agree with a condition / "maybe later"; a tired B can't accept something tiring now (may offer "after I rest"); no violence, nothing sexual; whispers: "<name> quietly decided: <text> — use it in <name>'s next line, as their own idea"; `answerWords`: "B answers with this, in B's own words"; `forced`: the talk ends now with that outcome; `final`: must end now with an outcome; goal null → "A wants to convince B of something that fits A's goals and feelings (an activity at a place, or about feelings toward someone); say it in A's first line and put it in "goal"". JSON shape: `{"lines":[{"speaker","text"}],"done":bool,"outcome":"yes|no|condition|later"|null,"condition":str|null,"goal":str|null,"plan":[{"zone","action","dish"}]|null,"feeling":{"toward","delta"}|null,"deltaAtoB":n,"deltaBtoA":n,"summary":str|null}`. Never contains the words of Global Constraints' banned list.
    - `parsePersuasionChunk(raw: string, names: string[], places: PlaceOption[]): PersuasionChunk` — throws when no valid line; drops lines by unknown speakers, plan steps with unknown zone/action (max 3), clamps deltas to ±20; `done` forced true when `outcome` is set.
    - `interface PersuasionRequest { persuaderId: string; targetId: string; goal: string | null; groupIds: string[]; context: string | null; ownerDecides: boolean }`.
    - `interface PersuasionDeps { db: DB; llm: LlmClient; registry: TalkRegistry; isWatched: () => boolean; emitLines: (e: TalkLinesEvent) => void; emitState: (e: TalkStateEvent) => void; emitWorld: () => Promise<unknown>; onFirstChunk?: (c: TalkControl, goal: string | null) => void /* Task 6: opens the "persuade" card */; now?: () => Date; wait?: (ms: number) => Promise<void> }`.
    - `runPersuasion(req, deps): Promise<{ outcome: PersuasionOutcome; lines: number; calls: number } | null>` — null when the registry refuses. Loop: before each call, `stopped` or `!isWatched()` → end "later" with no call; `final` = last allowed call, or elapsed ≥ PERSUASION_MAX_MS − 30_000, or a yes/no `answer`; call; emit `talk_lines` (TalkLine per line); after the first chunk call `onFirstChunk`; with `ownerDecides` and no answer, wait (in 1 s steps via `wait`) until an answer arrives or INVITE_ANSWER_MS from the start; otherwise `wait(sum of captionMs(lines))`; whispers are drained into the next prompt. A throw or bad JSON ends "later". Always: emit `talk_state` start/end, `registry.close`.
    - `interface PersuasionTotals { goal: string | null; lines: { speaker: string; text: string }[]; outcome: PersuasionOutcome; condition: string | null; plan: NextStep[] | null; feeling: { toward: string; delta: number } | null; deltaAtoB: number /* summed, clamped ±20 */; deltaBtoA: number; summary: string | null }`.
    - `applyPersuasionOutcome(db: DB, r: PersuasionTotals, persuader: Twin, target: Twin, group: Twin[], now: Date): Promise<void>` — members = persuader, target, group. yes/condition with a plan: each member gets the plan with partner = the first other member; a member with an active `cook` order, or the target on "condition", gets the whole plan queued (`setQueuedSteps`) instead of an order now; a tired member gets `[home sleep, …plan]` queued; others get `plan[0]` as an auto act order now (`orderEnergy`, `actHoldMs`) and the rest queued. Yes about feelings: `relRepo.applyDelta(target, toward, delta)` + target memory. Every outcome: `deltaAtoB` / `deltaBtoA` applied, a memory for every member (`summary` or the goal), the conversation saved with `kind: "persuade"`, `moment: outcomeLine(…)`.

- [ ] **Tests first** (canned `LlmClient` returning queued JSON strings, instant `wait`, testcontainer DB like `orderedTalk.test.ts`):
  - parse: unknown speaker dropped; a plan step "fly to the moon" dropped; delta 99 → 20; `outcome:"yes"` → `done` true; no lines → throws.
  - prompt: goal null → contains `"goal"` instruction; whisper text appears; banned-words regex from Task 2 does not match.
  - run: chunk1 `{done:false}` + chunk2 `{outcome:"yes", plan:[{zone:"cinema",action:"watch_movie"}]}` → 2 calls, `talk_lines` emitted twice, both twins get cinema orders with each other as partner, conversation saved kind "persuade" with all lines and moment "✅ Sena said yes".
  - target has an active `cook` order + outcome "yes" → target's order unchanged, cinema step queued.
  - `stopped` set after chunk 1 → no 2nd call, outcome "later". (Review Focus 1)
  - `isWatched` false after chunk 1 → no 2nd call, outcome "later", registry free again. (Review Focus 2)
  - chunk 1 is `"not json"` → outcome "later", nothing saved crashes, registry free. (Review Focus 3)
  - 5 chunks all `done:false` → exactly 5 calls; the 5th prompt says it must end now.
  - `ownerDecides` + `answer({kind:"no"})` during the wait → next prompt is forced "no".
  - feelings goal: `{outcome:"yes", feeling:{toward:"Ravi", delta:8}}` → Sena→Ravi score +8.
  - registry: second `open` with an overlapping twin → null; `close` frees the claims.
- [ ] Run → FAIL; implement; backend tests green.

### Task 5: Invitations (helper C — parallel with 2, 4, 7)

**Files:** Create `apps/backend/src/sim/invitations.ts`; Tests `apps/backend/test/sim/invitations.test.ts`.

**Interfaces:**
- Consumes Task 1 (`InvitationView`, `invitationText`, constants, `isMainTwin`, `canJoinMoment`), existing `placeOptions`, `PLACES`, repos, `setQueuedSteps`, `orderEnergy`, `isTiring`, `staminaOf`.
- Produces:
  - `class InvitationBox { constructor(emit: (v: InvitationView | null) => void, now?: () => Date); current(): InvitationView | null; canOpen(): boolean; open(v: Pick<InvitationView, "kind" | "fromTwinIds" | "fromNames" | "text" | "zone" | "action">, onTimeout: (v: InvitationView) => void): InvitationView; decide(id: string, d: NonNullable<InvitationView["decided"]>): InvitationView | null; stop(): void }` — `open` sets `decideAt = now + INVITE_ANSWER_MS` and starts the timeout; `decide` cancels it, emits the decided card and clears it (emit null) after INVITE_DECIDED_SHOW_MS; `canOpen` = no card and ≥ INVITE_GAP_MS since the last `open`.
  - `mainCanBeInvited(main: Twin, now: Date, inTalk: boolean): boolean` — not asleep (active `sleep` act or at home charging), no non-auto active order, not in a talk.
  - `chooseInvitation(main: Twin, all: Twin[], rels: Relationship[], now: Date, random: () => number): { inviters: Twin[]; zone: string; action: string } | null` — 1–2 inviters among free non-main twins (`canJoinMoment` rules), weighted toward those whose feeling toward the main twin is higher (score ≤ −20 never invites); a place with room for the group + 1 (`placeOptions`), its main action; nothing tiring when anyone in the group (main included) is tired.
  - `decideByItself(main: Twin, inv: InvitationView, llm: LlmClient | null, db: DB, now: Date): Promise<{ accept: boolean; line: string }>` — main under a player order → `{accept: false, line: "I can't right now — maybe next time!"}` with no AI call; no llm or AI failure → rule: accept when the average feeling toward the inviters ≥ 0 and not too tired for it; else one AI call (personality, feelings, energy, what it's doing; JSON `{"accept":bool,"line":"…"}`, first person, no "owner").
  - `applyInvitationAnswer(db: DB, inv: InvitationView, accept: boolean, now: Date): Promise<string>` — returns the decided text for the card. Inviters that no longer exist are skipped; when none are left → "<names> left the village" and nothing moves. Accept: everyone goes together (main twin's active `cook` → the step is queued; tired → sleep first, then queued); feelings +3 both ways; memories. Decline: inviters go without the main twin; inviter→main −2; memories. Saves a conversation `kind: "invite"` with the card text and the answer line.
  - `startInvitation(box: InvitationBox, d: { db: DB; llm: LlmClient | null; now: () => Date; random: () => number; inTalk: (twinId: string) => boolean }): Promise<boolean>` — false when the box can't open, the main twin can't be invited, or `chooseInvitation` is null; `chooseInvitation` → inviters get their orders at the place now (they are going anyway) → `box.open({kind: "invite", …, text: invitationText(names, place.name)}, onTimeout)`; onTimeout → `decideByItself` → `applyInvitationAnswer` → `box.decide(id, {by: "twin", …})`.

- [ ] **Tests first** (fake timers for the box; testcontainer DB for the rest):
  - box: `open` then `canOpen()` false; after `decide` + 6 s → emit(null); a 2nd `open` within 180 s refused by `canOpen`; no answer for 90 s → `onTimeout` once.
  - `chooseInvitation`: a rival (score −30) never invites; a tired main twin is never invited to the gym; returns null when nobody is free.
  - `mainCanBeInvited` false while asleep / under a player order / in a talk.
  - `decideByItself` with main under a player order → accept false, llm spy not called. (Review Focus 5)
  - `applyInvitationAnswer(accept)` → main twin gets the cinema order with an inviter as partner; feelings +3; a main twin that is cooking keeps its cook order and gets the step queued.
  - one inviter deleted, accept → no throw, the remaining inviter and main twin go; all inviters deleted → returns "Sena left the village", nothing moves. (Review Focus 4)
- [ ] Run → FAIL; implement; backend tests green.

### Task 6: Server wiring + whisper (me, after 3–5)

**Files:** Modify `apps/backend/src/api/server.ts`, `src/chat/{commands,twinChat}.ts` (after Task 2 lands — same file); Create `apps/backend/src/chat/whisper.ts`; Tests `apps/backend/test/chat/{whisper,commands,twinChat}.test.ts`.

- **"Convince" from chat (D start):** `parseCommand` returns `{type: "persuade", targetName, goal}` when a clause has `convince` / `persuade` / `ask <name> to`: the target is the villager named in the message (so "go talk to Sena and convince her to go to the cinema" works with "her"/"him"/"them"), the goal is the text after `convince|persuade <name|her|him|them> (to)?` or `ask <name> to` ("go to the cinema"). It wins over the plain `talk_to` of the same message. Chat tool `persuade` `{ name (enum villagers), goal }` — description "Walk over to a villager and try to convince them of something you want (an activity, or about feelings toward someone)". `applyCommand` → a `talk_to` order with `goal` and label `Going to convince ${name}`; `commandAck` → `Going to find ${name} — I'll try to convince them!`. The server schedules `{ targetId, kind: "persuade", goal }`.

- One `TalkRegistry`, one `InvitationBox(emit → io.emit("invitation", v))`. `TalkScheduler` run: `p.kind === "talk"` → `talkOnArrival` (as today); `"persuade"` → `runPersuasion(…, { onFirstChunk })`, where `onFirstChunk` for `ownerDecides` opens a `"persuade"` card `"${name}: \"${goal}\" — agree?"` whose answers go to `registry.answer` (timeout → nothing: the engine lets the twin decide itself).
- `/api/order/arrived`: `talks.arrived(twinId)` for any twin (not only the player's).
- `startWorldClock({ …, runMoment })` (MomentDeps.invitations = `{ canOpen: () => box.canOpen(), mainInvitable: (m) => mainCanBeInvited(m, now, registry.activeFor(m.id) !== null), start: () => startInvitation(box, …) }`) → `runOthersMoment(pickWeighted(MOMENT_MIX))` / `runMainMoment(pickWeighted(MAIN_MIX))`; `runBeat` = `runDay(llm, { onlyTwinIds, beats: 1, nudgeBigMove })` + `io.emit("day")`. At startup `ensureCalmOnce()` before the clocks start.
- Routes: `GET /api/invitation` → `box.current()`; `POST /api/invitations/:id/answer` body `{ answer: "yes" | "no" }` or `{ words: string }` (≤ 300 chars) — "invite" + yes/no → `applyInvitationAnswer` then `decide(by "you")`; "invite" + words → `decide(by "you", "words")` then `sendToTalk(main, firstLivingInviter, {kind: "persuade", goal: words, groupIds: inviters, context: card text})`; "persuade" → `registry.answer`. 404 for an unknown or already decided card.
- `whisper.ts`: `whisperToTwin(userId: string, text: string, registry: TalkRegistry, db: DB): Promise<ChatResult | null>` — no talk → null; `parseCommand(text, names)` non-null → `registry.stop(id)` and null (the normal chat runs the order); else `registry.whisper`, chat history `owner: text` / `twin: "🤫 Got it."`, returns a ChatResult with that reply and `worldChanged: false`. `/api/chat` calls it first.
- On a player order (`result.command`) `registry.stop` for that twin as well as `talks.cancel`.

- [ ] **Tests first** — `commands.test.ts`: "go talk to Sena and convince her to go to the cinema" → `{type: "persuade", targetName: "Sena", goal: "go to the cinema"}`; "persuade Ravi to forgive Omar" → goal "forgive Omar"; "ask Sena to cook pasta with me" → persuade; "talk to Sena" still `talk_to`; `applyCommand(persuade)` → order kind `talk_to` with `goal`. `twinChat.test.ts`: tool call `persuade {name: "Sena", goal: "…"}` → the persuade command. `whisper.test.ts`: in a talk, "tell her Ravi is coming too" → whisper stored, reply "🤫 Got it.", no LLM; "go to the gym" → `stopped` true and returns null (Review Focus 1); not in a talk → null.
- [ ] Run → FAIL; implement; full backend suite + typecheck green. Restart is automatic (watcher on :4000).

### Task 7: Web (helper D — parallel with 2–5 once Task 1 is in)

**Files:** Create `apps/web/components/hud/InvitationCard.tsx`, `apps/web/lib/hud/invitation.ts`; Modify `apps/web/app/page.tsx`, `apps/web/components/TwinChat.tsx`, `apps/web/lib/hud/talks.ts` (+ its tab component), `apps/web/components/settings/AiSettingsForm.tsx`, `apps/web/lib/settings/models.ts`; Tests `apps/web/test/hud/{invitation,talks}.test.ts`, `test/settings/models.test.ts`.

- `invitation.ts`: `secondsLeft(inv: InvitationView, now: Date): number` (≥ 0); `countdownText(s: number): string` → "Your twin decides in 1:12"; `decidedText(inv): string` → by you: "You said yes" / "You said no" / "You answered: …"; by twin: the twin's line.
- `InvitationCard`: same corner and look as `ApprovalCard` (top 80, centred, amber edge); title "Invitation" (kind invite) or "Needs your decision" (kind persuade); the card text; buttons **Yes** / **No**; a one-line input "Answer in your own words…" + send; the countdown; when `decided`, buttons hide and `decidedText` shows.
- `page.tsx`: state `invitation` from socket `"invitation"` and `GET /api/invitation` on load; answer → `POST /api/invitations/:id/answer`. Socket `"talk_lines"` → `enqueueCaptions` (colour from the twin), so every line shows; `setTalksVersion` on `"talk_state"` end. `myTalk` = latest `talk_state` not ended that includes my twin → `TwinChat` prop `whisperTo: string | null`.
- `TwinChat`: when `whisperTo` is set the placeholder is `Whisper to ${twinName}…` and the owner bubble shows a 🤫 prefix.
- Talks tab: kind labels "persuade" → "🗣️ Persuasion", "invite" → "💌 Invitation"; the `moment` line shows the outcome.
- Settings chattiness copy: calm "A village moment every 2–5 minutes. Your twin always has its full brain. Fewest AI calls." (marked default), normal "A moment every 1–3 minutes.", busy "A moment every 30 seconds to 2 minutes. Most AI calls."; `useState` / fallback default "calm"; `costLine` uses `callsPerHour(c)`.

- [ ] **Tests first**: `secondsLeft` at decideAt − 72 s → 72, after → 0; `countdownText(72)` = "Your twin decides in 1:12"; `decidedText` three "you" cases + twin line; talks label for "persuade"/"invite"; `costLine(anthropicInfo, haikuId, "calm")` matches `/≈ \$0\.0\d \/ hour/`.
- [ ] Run → FAIL; implement; web tests + typecheck green.

### Task 8: Finish (me)

- [ ] README: "Where AI is used" table (moments, main twin, persuasion, invitations), cost section with the new calls/hour and ≈ $2/month, a short "Invitations and persuasion" how-to ("convince Sena to go to the cinema", whisper, card).
- [ ] All three suites + typecheck green.
- [ ] Browser check on :3000 (calm): a card appears and Yes/No/words work; "convince <name> to …" plays line by line; whisper placeholder shows; the Talks tab lists the persuasion. Close the tab after.
- [ ] Memory + brain note (aivillage project). Commit only when asked.
