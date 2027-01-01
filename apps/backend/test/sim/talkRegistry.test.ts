import { describe, it, expect } from "vitest";
import { TalkRegistry } from "../../src/sim/talkRegistry.js";
import { isClaimed } from "../../src/sim/twinLocks.js";

describe("TalkRegistry", () => {
  it("opens a talk, claims its twins and refuses an overlapping one", () => {
    const reg = new TalkRegistry();
    const c = reg.open(["reg-a", "reg-b"], "reg-a", "reg-b", false)!;
    expect(c).toMatchObject({ twinIds: ["reg-a", "reg-b"], persuaderId: "reg-a", targetId: "reg-b", ownerDecides: false, whispers: [], answer: null, stopped: false });
    expect(isClaimed("reg-a")).toBe(true);
    expect(isClaimed("reg-b")).toBe(true);
    expect(reg.open(["reg-b", "reg-c"], "reg-c", "reg-b", false)).toBeNull();
    expect(isClaimed("reg-c")).toBe(false);
    expect(reg.activeFor("reg-b")?.id).toBe(c.id);
    expect(reg.activeFor("reg-c")).toBeNull();
  });

  it("close frees the claims, so the twins can talk again", () => {
    const reg = new TalkRegistry();
    const c = reg.open(["reg-d", "reg-e"], "reg-d", "reg-e", false)!;
    reg.close(c.id);
    expect(isClaimed("reg-d")).toBe(false);
    expect(isClaimed("reg-e")).toBe(false);
    expect(reg.activeFor("reg-d")).toBeNull();
    expect(reg.open(["reg-e", "reg-f"], "reg-f", "reg-e", false)).not.toBeNull();
  });

  it("collects whispers, answers and stops on the open talk", () => {
    const reg = new TalkRegistry();
    const c = reg.open(["reg-g", "reg-h"], "reg-g", "reg-h", true)!;
    reg.whisper(c.id, "  tell her Ravi is coming too ");
    reg.whisper(c.id, "   ");
    reg.answer(c.id, { kind: "words", text: "Only if we get popcorn" });
    expect(c.whispers).toEqual(["tell her Ravi is coming too"]);
    expect(c.answer).toEqual({ kind: "words", text: "Only if we get popcorn" });
    reg.stop(c.id);
    expect(c.stopped).toBe(true);
    // unknown ids are ignored
    reg.whisper("nope", "x");
    reg.answer("nope", { kind: "yes" });
    reg.stop("nope");
    reg.close("nope");
    reg.close(c.id);
  });
});

describe("TalkRegistry.stopAll", () => {
  it("stops every live talk", () => {
    const r = new TalkRegistry();
    const a = r.open(["all-1", "all-2"], "all-1", "all-2", false)!;
    const b = r.open(["all-3", "all-4"], "all-3", "all-4", false)!;
    r.stopAll();
    expect([a.stopped, b.stopped]).toEqual([true, true]);
    r.close(a.id);
    r.close(b.id);
  });
});
