import { describe, it, expect, vi } from "vitest";
import type { Chattiness, LlmClient } from "@aivillage/shared";
import { startWorldClock } from "../../src/sim/worldClock.js";

const T0 = new Date("2026-10-24T12:00:00Z");
const LLM: LlmClient = { generate: async () => "" };

/** A clock driven by hand: tick() is one 5-second step; `now` moves with it. */
function setup(opts: { watched?: () => boolean; llm?: LlmClient | null; chattiness?: () => Chattiness } = {}) {
  const clock = { now: T0 };
  const runMoment = vi.fn(async (_side: string, _llm: LlmClient, _c: Chattiness) => {});
  const wc = startWorldClock({
    isWatched: opts.watched ?? (() => true),
    getLlm: async () => (opts.llm === undefined ? LLM : opts.llm),
    getChattiness: async () => (opts.chattiness ?? (() => "calm" as Chattiness))(),
    runMoment,
    now: () => clock.now,
    random: () => 0, // the shortest wait: calm = 120 s
    tickMs: 5_000,
    autoStart: false
  });
  const advance = async (ms: number) => {
    for (let t = 0; t < ms; t += 5_000) {
      clock.now = new Date(clock.now.getTime() + 5_000);
      await wc.tick();
    }
  };
  return { wc, runMoment, advance, clock };
}

const sides = (m: { mock: { calls: unknown[][] } }) => m.mock.calls.map((c) => c[0]);

describe("startWorldClock: a moment for the others and one for my twin, every 2–5 min at calm", () => {
  it("nothing before the first wait; then one 'others' and one 'main' moment", async () => {
    const { wc, runMoment, advance } = setup();
    await advance(115_000);
    expect(runMoment).not.toHaveBeenCalled();
    await advance(5_000);
    expect(sides(runMoment).sort()).toEqual(["main", "others"]);
    expect(runMoment.mock.calls[0][1]).toBe(LLM);
    expect(runMoment.mock.calls[0][2]).toBe("calm");
    await advance(115_000);
    expect(runMoment).toHaveBeenCalledTimes(2); // the next ones are 120 s after the first
    await advance(5_000);
    expect(runMoment).toHaveBeenCalledTimes(4);
    wc.stop();
  });

  it("frozen while nobody watches: the wait does not run down", async () => {
    let watched = false;
    const { wc, runMoment, advance } = setup({ watched: () => watched });
    await advance(60_000);
    watched = true;
    await advance(115_000);
    expect(runMoment).not.toHaveBeenCalled();
    await advance(5_000);
    expect(runMoment).toHaveBeenCalledTimes(2);
    wc.stop();
  });

  it("the tab closes during the first moment: the second one waits until somebody watches again", async () => {
    let watched = true;
    const { wc, runMoment, advance } = setup({ watched: () => watched });
    runMoment.mockImplementationOnce(async () => { watched = false; });
    await advance(120_000);
    expect(runMoment).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(runMoment).toHaveBeenCalledTimes(1);
    watched = true;
    await advance(5_000);
    expect(sides(runMoment)).toEqual(["others", "main"]);
    wc.stop();
  });

  it("no AI set up → no moments", async () => {
    const { wc, runMoment, advance } = setup({ llm: null });
    await advance(300_000);
    expect(runMoment).not.toHaveBeenCalled();
    wc.stop();
  });

  it("a chattiness change applies to the next wait", async () => {
    let c: Chattiness = "calm";
    const { wc, runMoment, advance } = setup({ chattiness: () => c });
    await advance(115_000);
    c = "busy"; // the wait after the next moments: 30 s at random() = 0
    await advance(5_000);
    expect(runMoment).toHaveBeenCalledTimes(2);
    await advance(30_000);
    expect(runMoment).toHaveBeenCalledTimes(4);
    wc.stop();
  });

  it("a failing moment is logged, never thrown, and the clock goes on", async () => {
    const { wc, runMoment, advance } = setup();
    runMoment.mockRejectedValueOnce(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await advance(120_000);
    await advance(120_000);
    expect(runMoment).toHaveBeenCalledTimes(4);
    err.mockRestore();
    wc.stop();
  });

  it("a failed settings read is logged, never thrown, and the self-running clock goes on", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const runMoment = vi.fn(async () => {});
    const getLlm = vi.fn(async (): Promise<LlmClient | null> => LLM).mockRejectedValueOnce(new Error("db down"));
    let now = T0.getTime();
    const wc = startWorldClock({
      isWatched: () => true, getLlm, getChattiness: async () => "calm", runMoment,
      now: () => new Date((now += 60_000)), random: () => 0, tickMs: 1
    });
    await vi.waitFor(() => expect(runMoment).toHaveBeenCalled());
    wc.stop();
    expect(getLlm.mock.calls.length).toBeGreaterThan(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
