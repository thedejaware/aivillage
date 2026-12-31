// --- Live talks: persuasions line by line, and invitations to the player's twin ---

/** How a persuasion ended. */
export type PersuasionOutcome = "yes" | "no" | "condition" | "later";

/** One spoken line, pushed live to the caption bar. */
export interface TalkLine {
  twinId: string;
  name: string;
  text: string;
}

/** Socket "talk_lines": the next lines of a live talk. */
export interface TalkLinesEvent {
  talkId: string;
  lines: TalkLine[];
}

/** Socket "talk_state": a live persuasion started (ended false) or ended. */
export interface TalkStateEvent {
  talkId: string;
  twinIds: string[];
  persuaderName: string;
  targetName: string;
  goal: string | null;
  ended: boolean;
  outcome: PersuasionOutcome | null;
}

/** Socket "invitation" (or null when the card goes away): the one card above the chat. */
export interface InvitationView {
  id: string;
  /** "invite": others are going somewhere; "persuade": someone is talking your twin into something */
  kind: "invite" | "persuade";
  fromTwinIds: string[];
  fromNames: string[];
  /** "Sena and Ravi are going to the cinema. Join?" */
  text: string;
  zone: string | null;
  action: string | null;
  createdAt: string; // ISO
  /** after this the twin decides by itself (ISO) */
  decideAt: string;
  decided: { by: "you" | "twin"; answer: "yes" | "no" | "words"; text: string } | null;
}

/** Without an answer, the twin decides by itself after this long. */
export const INVITE_ANSWER_MS = 90_000;
/** At least this long between two cards. */
export const INVITE_GAP_MS = 180_000;
/** A decided card stays this long, then goes away. */
export const INVITE_DECIDED_SHOW_MS = 6_000;
/** A persuasion lasts at most this long… */
export const PERSUASION_MAX_MS = 180_000;
/** …and at most this many AI calls. */
export const PERSUASION_MAX_CALLS = 5;

const listNames = (names: string[]): string =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** "Sena and Ravi are going to the cinema. Join?" */
export function invitationText(fromNames: string[], placeName: string): string {
  return `${listNames(fromNames)} ${fromNames.length === 1 ? "is" : "are"} going to ${placeName}. Join?`;
}

/** The outcome line saved with a persuasion (shown in the Talks tab). */
export function outcomeLine(targetName: string, outcome: PersuasionOutcome, condition: string | null): string {
  switch (outcome) {
    case "yes":
      return `✅ ${targetName} said yes`;
    case "no":
      return `❌ ${targetName} said no`;
    case "condition":
      return `⏳ ${targetName}: yes, ${condition ?? "but not right now"}`;
    case "later":
      return `🤔 ${targetName}: maybe later`;
  }
}

/** The player's own twin: the main one, with an owner. */
export function isMainTwin(t: { role?: string; ownerUserId: string | null }): boolean {
  return t.role === "main" && t.ownerUserId !== null;
}
