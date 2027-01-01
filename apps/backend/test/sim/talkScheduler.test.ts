import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TalkScheduler, type PendingTalk } from "../../src/sim/orderedTalk.js";

const talk = (targetId: string): PendingTalk => ({ targetId, kind: "talk" });

describe("TalkScheduler", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts the talk as soon as the twin reports arrival", () => {
    const run = vi.fn();
    const s = new TalkScheduler(run, 20_000);
    s.schedule("me", talk("ravi"));
    expect(s.arrived("me")).toBe(true);
    expect(run).toHaveBeenCalledWith("me", talk("ravi"));
    vi.advanceTimersByTime(30_000);
    expect(run).toHaveBeenCalledTimes(1); // the fallback never double-fires
  });

  it("falls back to a timer when nobody reports arrival", () => {
    const run = vi.fn();
    const s = new TalkScheduler(run, 20_000);
    s.schedule("me", talk("ravi"));
    vi.advanceTimersByTime(19_999);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledWith("me", talk("ravi"));
  });

  it("a new order replaces the pending talk", () => {
    const run = vi.fn();
    const s = new TalkScheduler(run, 20_000);
    s.schedule("me", talk("ravi"));
    s.schedule("me", talk("aiko"));
    vi.advanceTimersByTime(20_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("me", talk("aiko"));
  });

  it("cancel drops the pending talk; arrival without one does nothing", () => {
    const run = vi.fn();
    const s = new TalkScheduler(run, 20_000);
    s.schedule("me", talk("ravi"));
    s.cancel("me");
    expect(s.arrived("me")).toBe(false);
    vi.advanceTimersByTime(30_000);
    expect(run).not.toHaveBeenCalled();
  });

  it("carries a persuasion's goal and group to the run", () => {
    const run = vi.fn();
    const s = new TalkScheduler(run, 20_000);
    const p: PendingTalk = { targetId: "sena", kind: "persuade", goal: "go to the cinema", groupIds: ["ravi"], context: null, ownerDecides: false };
    s.schedule("me", p);
    s.arrived("me");
    expect(run).toHaveBeenCalledWith("me", p);
  });
});

describe("TalkScheduler.cancelAll", () => {
  it("no waiting talk starts any more", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const s = new TalkScheduler(run, 20_000);
    s.schedule("a", talk("ravi"));
    s.schedule("b", talk("ravi"));
    s.cancelAll();
    vi.advanceTimersByTime(60_000);
    expect(s.arrived("a")).toBe(false);
    expect(run).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
