import { describe, it, expect } from "vitest";
import { MAIN_MIX, MOMENT_MIX, MOMENT_PACE, NEXT_STEP_CAP, momentDelayMs, pickWeighted, PLAN_STEPS, callsPerHour, hourlyCost, formatHourlyCost } from "../src/index.js";

describe("MOMENT_PACE", () => {
  it("calm = a moment every 2–5 min, normal 1–3 min, busy 30 s–2 min", () => {
    expect(MOMENT_PACE).toEqual({
      calm: { minMs: 120_000, maxMs: 300_000 },
      normal: { minMs: 60_000, maxMs: 180_000 },
      busy: { minMs: 30_000, maxMs: 120_000 }
    });
  });

  it("momentDelayMs picks uniformly inside the range", () => {
    expect(momentDelayMs("calm", () => 0)).toBe(120_000);
    expect(momentDelayMs("calm", () => 0.999)).toBeLessThan(300_000);
    expect(momentDelayMs("busy", () => 0.5)).toBe(75_000);
  });
});

describe("pickWeighted", () => {
  it("40% conversation, 30% persuasion, 20% invitation, 10% big move", () => {
    expect(pickWeighted(MOMENT_MIX, () => 0.1)).toBe("conversation");
    expect(pickWeighted(MOMENT_MIX, () => 0.45)).toBe("persuasion");
    expect(pickWeighted(MOMENT_MIX, () => 0.75)).toBe("invitation");
    expect(pickWeighted(MOMENT_MIX, () => 0.95)).toBe("bigmove");
    expect(pickWeighted(MAIN_MIX, () => 0.2)).toBe("talk");
    expect(pickWeighted(MAIN_MIX, () => 0.99)).toBe("beat");
  });
});

describe("PLAN_STEPS", () => {
  it("one planning call writes a to-do list of 3 activities", () => {
    expect(PLAN_STEPS).toBe(3);
  });
});

describe("NEXT_STEP_CAP", () => {
  it("limits next-step AI turns per minute", () => {
    expect(NEXT_STEP_CAP).toEqual({ calm: 3, normal: 6, busy: 10 });
  });
});

describe("callsPerHour", () => {
  it("grows with chattiness", () => {
    expect(callsPerHour("calm")).toBeLessThan(callsPerHour("normal"));
    expect(callsPerHour("normal")).toBeLessThan(callsPerHour("busy"));
    // clock: 60 ticks × 2 twins × 1.5 calls = 180; to-do lists: 10 twins × 24 activities / 3 per list = 80
    // calm ≈ a quarter of the old "normal" (260 calls / hour)
    expect(callsPerHour("calm")).toBeGreaterThanOrEqual(50);
    expect(callsPerHour("calm")).toBeLessThanOrEqual(65);
  });
});

describe("hourlyCost", () => {
  const haiku = { input: 0.1, output: 0.5 }; // $ per million tokens

  it("estimates dollars per hour from the model's price", () => {
    // one call ≈ 2000 in × $0.10 + 200 out × $0.50 per million = $0.0003
    expect(hourlyCost("normal", haiku)).toBeCloseTo(callsPerHour("normal") * 0.0003, 5);
    expect(hourlyCost("busy", haiku)).toBeGreaterThan(hourlyCost("normal", haiku));
  });

  it("calm, 4 hours a day for a month ≈ $2 with Claude Haiku", () => {
    const month = hourlyCost("calm", haiku) * 4 * 30;
    expect(month).toBeGreaterThanOrEqual(1.5);
    expect(month).toBeLessThanOrEqual(3);
  });

  it("formats small amounts readably", () => {
    expect(formatHourlyCost(0.054)).toBe("≈ $0.05 / hour");
    expect(formatHourlyCost(0.004)).toBe("< $0.01 / hour");
    expect(formatHourlyCost(1.8)).toBe("≈ $1.80 / hour");
  });
});
