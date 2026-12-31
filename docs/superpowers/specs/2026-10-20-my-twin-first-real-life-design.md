# "My twin first" + real-life invitations and persuasion — design

Date: 2026-10-20. Status: approved by the owner ("yes this captures what I want"), plus section E.
Builds on: `2026-10-17-village-main-street-design.md`, `2026-10-19-library-and-kitchen-design.md`.

## Why

The village makes too many AI calls: at "normal" chattiness ~260 per hour (≈ $0.08/hour with Claude
Haiku), and everyone who runs it pays for their own AI.

The owner's key insight: **"I don't read what other twins do or talk to each other — I only care
about my twin a lot."** But he doesn't want to lose the other twins' AI life either: "instead of
totally removing, we can reduce it." And he wants it to feel like **real life**: twins invite each
other, bargain, say no, ask questions, change their minds — and the owner takes part.

Success: the owner plays for a few days and (1) his twin feels fully alive, (2) the village still has
real moments, (3) he gets invited, answers, and watches persuasions unfold line by line, and (4) the
AI bill drops to roughly a quarter of today's.

## Goals (owner's three pieces: A, C, D)

- **A. Cheaper village, "my twin first".** Spend AI where the owner looks: his twin. Other twins get
  fewer, better AI moments.
- **C. Invitations to my twin.** Other twins invite the owner's twin; a card pops up; the owner answers
  yes / no / in his own words ("first go to the library all together, then the cinema"); if he doesn't
  answer, his twin decides by itself.
- **D. Live persuasion.** "go talk to Sena and convince her to go to the cinema": a real back-and-forth
  the owner watches line by line, can whisper advice into, and which ends in yes / no / a condition.
  Also happens between other twins, and from other twins to the owner's twin.

## Non-goals

- No multiplayer.
- No new places or activities.
- Prompt caching / switching models is not part of this (a possible later cost step).

## Anti-goals

- A village that feels dead (long silent stretches, twins only wandering).
- An owner spammed by cards, or a card that blocks play.
- Twins that agree to everything (no realism) or argue forever.
- A cost cut that silently makes the owner's own twin dumber.

## A. Cheaper village — "my twin first"

1. **Calm by default.** New villages start at "calm" (owner: "Calm by default makes sense to me").
   My call: the owner's existing village is switched to calm once; he can change it in Settings.
2. **The owner's main twin keeps the full AI:** chat replies, its own to-do-list planning (AI, not
   rules), every conversation it is part of, invitations and persuasions involving it. **It also starts
   things by itself** at the moments' rhythm (owner agreed: "every 2–5 minutes"): it walks up to someone
   and starts a talk or tries to convince them of something; the "Needs your decision" card for big moves
   stays.
3. **Other twins plan their day with rules (no AI)** — the existing rule planner (`ruleNextStep`):
   they still walk, cook, swim, sleep, respect energy and capacity. Emoji side chats stay as today.
4. **Other twins get AI "moments" every 2–5 minutes** (owner: "10 minutes is a lot. What about 2–5
   minutes?"). Random interval between 2 and 5 minutes. A moment is one of: a conversation between two
   other twins, a persuasion between two other twins (D), an invitation to the owner's twin (C), or a
   big move. (My call on the mix: roughly — 40% conversation, 30% persuasion, 20% invitation to the
   owner's twin, 10% big move; the builder may tune it.)
5. **Chattiness scales the moments, not the old behaviour** (my call, after the builder check): calm =
   a moment every 2–5 min, normal = every 1–3 min, busy = every 30 s–2 min. At every level other twins
   plan with rules; today's "every twin plans with AI" path is retired.
6. **Cost target:** about 50–60 AI calls per hour at calm with 10 twins (today ~260 at normal), i.e.
   a 4-hours-a-day player ≈ $2/month with Claude Haiku. Update the cost estimate in `aiCost.ts`, the
   Settings cost line and the README to match the new model.

## C. Invitations to my twin

- **Who/when:** an invitation moment: one or two other twins decide to do something (an activity at a
  place, possibly a plan of steps) and ask the owner's twin to join. They choose based on their feelings
  toward it (friends invite more), their energy and what they like.
- **The card** (my call: same corner as today's "Needs your decision" approval card, above the chat):
  *"Sena and Ravi are going to the cinema. Join?"* with **Yes**, **No**, and a text box for the owner's
  own answer. It pops up live (pushed from the server, not on the next refresh). One card at a time; at
  most one invitation every ~3 minutes (my call) so it never spams.
- **Owner's own words** ("first go to the library all together and then the cinema"): the owner's twin
  passes it on **as a live persuasion talk (D)** — lines shown one by one, the owner can whisper, 2–3
  minutes at most (my call, after the builder check: one engine for invitations and persuasions). The
  inviters react in character — accept the new plan, push back, or say no. If accepted,
  the whole group follows the plan step by step together (each step a normal place activity with the
  normal energy / tired / capacity rules).
- **No answer:** after about 90 seconds (owner: "a minute or two") the owner's twin decides by itself,
  in character (its feelings, energy, what it's doing). The card then shows what it decided.
- **Feelings change either way** (owner: "these affect the friendship of the twins, such as likes,
  dislikes"): joining raises them, refusing lowers them a little, a counter-plan they accept raises them.
- **Busy owner's twin:** it can be invited while living freely or doing an auto activity; accepting
  stops that activity (a started meal still finishes first). While it's under an owner order or asleep,
  it isn't invited (my call).

## D. Live persuasion

- **What it can be about** (owner: "I want the second one"): an activity or place ("convince Sena to
  go to the cinema") **or feelings and relationships** ("convince Sena to forgive Ravi", "convince Omar
  to stop talking to Ali"). A "yes" to a feelings goal changes feelings and memories (e.g. Sena's
  feeling toward Ravi rises, she remembers forgiving him, and she may act on it later) instead of sending
  anyone somewhere. The AI judges the goal; safety rules still apply (no violence, nothing sexual).
- **Start:** the owner says "go talk to Sena and convince her to go to the cinema" (any "convince /
  persuade / ask X to …" phrasing; my call). The owner's twin walks to Sena, even if she is busy (e.g.
  cooking), and the persuasion starts on arrival — like today's "talk to X".
- **Between other twins:** a persuasion moment (A.4). **From another twin to the owner's twin:** it is an
  invitation (C) played as a live talk: **the owner decides with the same card** (yes / no / own words;
  owner: "since I'm the owner of my twin, I can answer them"), his twin decides by itself after ~90 s,
  and it counts toward the one-card-at-a-time limit (my call).
- **Realism:** the target's answers come from who she is — personality, feelings toward the persuader,
  energy, what she is doing now, what is offered, who else is coming. She can say **yes**, **no**, **ask
  questions** ("Which movie? Who else is coming?"), or **agree with a condition** ("after I finish my
  pasta"). Hard rules still apply: a tired twin can't accept something tiring now (she can offer "after
  I rest"); touch consent and safety rules are unchanged.
- **Length:** from ~30 seconds (a quick yes/no) up to 2–3 minutes at most (owner). It ends when there is
  an outcome: yes / no / yes-after-condition / "maybe later".
- **Live:** the lines appear one by one on the caption bar at reading speed (captions.ts), the speaker's
  💬 marker shows, and the whole talk is saved to the Talks tab with its outcome. (Today a conversation
  only shows each speaker's last line as a caption — persuasions must show every line.)
- **Whisper:** while the owner's twin is persuading (or being persuaded), the owner can type a hint
  ("tell her Ravi is coming too"); the twin uses it in its next line. (My call: during a persuasion the
  chat box becomes "Whisper to <twin>…"; an explicit new order still works and ends the talk.)
- **Cost shape:** the AI writes the talk in small pieces (2–4 lines per call); a short talk is 1 call, a
  3-minute talk with whispers ~3–5 calls. Persuasions are the "moments", so the hourly total stays
  within the A.5 target.
- **Outcome effects:** yes → the target stops what she is doing (or finishes first if that was her
  condition) and both go do it together; no → they part; feelings change by the AI's judgement within
  today's limits; a memory is written for both.

- **Other twins named in a talk** ("tell her Ravi is coming too") are just words: they aren't pulled in
  unless they are part of the invitation group (my call, after the builder check).

## E. My twin is me (owner, 2026-10-20)

> "Actually I'm not owner of the twin. I'm that twin. I'm the reflection of my twin. No need to mention
> owner. If I say sth, my twin is me."

- In the village, the player's twin **is** the player. Toward other twins it never mentions an "owner",
  a "player" or being told to do something: what the player asks becomes the twin's **own wish**
  ("I'd love to go to the cinema with you", not "my owner wants me to…"). A message to pass on is said
  as its own ("Dinner's ready, Sena!").
- Every AI prompt that frames the player as the twin's "owner" is reworded: the twin-to-twin
  conversation prompt (today: "<name>'s owner asked <name> to pass on this message"), the beat and
  next-step planner prompts ("your owner told you…"), the chat prompt, persuasion and invitation
  prompts. Facts the player shares are remembered as the twin's own life (first person, e.g. "I have a
  dog", not "Owner has a dog"); existing "Owner …" facts are read the same way.
- The private chat with the twin stays a chat between the player and his twin; only what reaches the
  village changes. UI wording for the player ("your twin", "Needs your decision") stays.

## Constraints

- No AI work without an open, active tab (auto-pause unchanged). No new background loops that call the
  AI when nobody watches.
- Energy, tiredness (< 20 → home), capacity, consent and safety rules all keep working.
- Owner chat and orders keep working at any time; a new owner order always wins.
- TDD; shared + web + backend suites and typecheck green.

## Left to the builder

- How moments are scheduled (inside the world clock or a new loop), the exact moment mix, and how a
  persuasion's chunks are paced against the caption reading time.
- The exact prompt wording and JSON shapes, and how the invitation card is pushed (a socket event).
- How the group plan from a counter-proposal is represented (e.g. queued steps with partners).
- Card styling within the existing HUD look.
