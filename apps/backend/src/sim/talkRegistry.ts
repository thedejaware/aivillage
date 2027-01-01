import { randomUUID } from "node:crypto";
import { claimTwins, releaseTwins } from "./twinLocks.js";

/** The player's answer on the card: yes, no, or their own words. */
export type TalkAnswer = { kind: "yes" } | { kind: "no" } | { kind: "words"; text: string };

/** One live talk (a persuasion): who is in it and what the player said meanwhile. */
export interface TalkControl {
  id: string;
  twinIds: string[];
  persuaderId: string;
  targetId: string;
  /** the target is the player's twin: the player answers with the card */
  ownerDecides: boolean;
  /** hints the player typed, not yet used in a prompt */
  whispers: string[];
  answer: TalkAnswer | null;
  /** a new order came: end before the next AI call */
  stopped: boolean;
}

/**
 * The live talks going on right now. A twin is in at most one; its twins are
 * claimed so the other loops leave them alone. In-memory: one backend process.
 */
export class TalkRegistry {
  private readonly talks = new Map<string, TalkControl>();

  /** Start a talk; null when any of the twins is already in one. */
  open(twinIds: string[], persuaderId: string, targetId: string, ownerDecides: boolean): TalkControl | null {
    const ids = [...new Set(twinIds)];
    if (ids.some((id) => this.activeFor(id))) return null;
    const c: TalkControl = { id: randomUUID(), twinIds: ids, persuaderId, targetId, ownerDecides, whispers: [], answer: null, stopped: false };
    this.talks.set(c.id, c);
    claimTwins(ids);
    return c;
  }

  activeFor(twinId: string): TalkControl | null {
    for (const c of this.talks.values()) if (c.twinIds.includes(twinId)) return c;
    return null;
  }

  whisper(id: string, text: string): void {
    const t = text.trim();
    const c = this.talks.get(id);
    if (c && t) c.whispers.push(t);
  }

  answer(id: string, a: TalkAnswer): void {
    const c = this.talks.get(id);
    if (c) c.answer = a;
  }

  stop(id: string): void {
    const c = this.talks.get(id);
    if (c) c.stopped = true;
  }

  /** Every live talk ends before its next AI call. */
  stopAll(): void {
    for (const c of this.talks.values()) c.stopped = true;
  }

  /** The talk is over: forget it and release its twins. */
  close(id: string): void {
    const c = this.talks.get(id);
    if (!c) return;
    this.talks.delete(id);
    releaseTwins(c.twinIds);
  }
}
