import { describe, it, expect } from "vitest";
import {
  DAY_CYCLE_SECONDS, REAL_TIME, SPEEDS, daynessAt, isSpeed, lightAt, villageClock, villageMs, withSpeed
} from "../src/index";

const at = (hh: number, mm = 0) => ((hh * 60 + mm) / 1440) * DAY_CYCLE_SECONDS * 1000;

describe("village clock", () => {
  it("offers normal speed and two faster ones", () => {
    expect(SPEEDS).toEqual([1, 1.25, 1.5]);
    expect(isSpeed(1.25)).toBe(true);
    expect(isSpeed(2)).toBe(false);
    expect(isSpeed("1.5")).toBe(false);
  });
  it("at normal speed shows what it always showed", () => {
    const now = Date.UTC(2027, 0, 1, 20, 0, 0);
    expect(villageMs(REAL_TIME, now)).toBe(now);
  });
  it("runs faster from the change on, without a jump", () => {
    const t = Date.UTC(2027, 0, 1);
    const fast = withSpeed(REAL_TIME, 1.5, t);
    expect(villageMs(fast, t)).toBe(t);
    expect(villageMs(fast, t + 1000)).toBe(t + 1500);
    const back = withSpeed(fast, 1, t + 1000);
    expect(villageMs(back, t + 1000)).toBe(t + 1500);
    expect(villageMs(back, t + 3000)).toBe(t + 3500);
  });
  it("names the light exactly as the sky on screen shows it", () => {
    expect(lightAt(at(0, 30))).toBe("dark");
    expect(lightAt(at(21))).toBe("dark");
    expect(lightAt(at(6))).toBe("sunrise");
    expect(lightAt(at(12))).toBe("day");
    expect(lightAt(at(18))).toBe("sunset");
    for (let m = 0; m < 1440; m += 5) {
      const ms = at(0, m);
      expect(lightAt(ms) === "dark", villageClock(ms)).toBe(daynessAt(ms) === 0);
    }
  });
});
