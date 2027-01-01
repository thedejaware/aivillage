import { describe, it, expect } from "vitest";
import {
  callsPerHour, energyPlanOf, fitToPace, isCharging, liveStamina, orderStatus, repace, settleEnergy, type OwnerOrder
} from "../src/index";

const T0 = Date.UTC(2027, 0, 1);
const iso = (ms: number) => new Date(ms).toISOString();
const order = (o: Partial<OwnerOrder> = {}): OwnerOrder => ({
  kind: "act", zone: "pool", targetName: null, label: "swim", issuedAt: iso(T0), holdUntil: iso(T0 + 130_000), energyTo: 88, ...o
});

describe("village speed: orders", () => {
  it("at normal speed an order stays as it is", () => {
    const o = order();
    expect(fitToPace(o, 1)).toBe(o);
  });
  it("at 2x an activity holds the twin half as long", () => {
    const o = fitToPace(order(), 2);
    expect(o.pace).toBe(2);
    expect(Date.parse(o.holdUntil)).toBe(T0 + 65_000);
    expect(fitToPace(o, 2)).toBe(o); // never twice
  });
  it("a walk over to talk keeps its time: the lines are read at normal speed", () => {
    const o = order({ kind: "talk_to", energyTo: undefined });
    expect(fitToPace(o, 1.5)).toBe(o);
  });
  it("energy moves with the speed, and ends at the same value", () => {
    const slow = order({ arrivedAt: iso(T0 + 20_000) });
    const fast = fitToPace(order({ arrivedAt: iso(T0 + 10_000) }), 2);
    expect(liveStamina(100, slow, T0 + 20_000 + 60_000)).toBe(90);
    expect(liveStamina(100, fast, T0 + 10_000 + 30_000)).toBe(90);
    expect(energyPlanOf(100, fast, T0 + 20_000)!.pace).toBe(2);
  });
  it("settling keeps later energy the same at a faster speed", () => {
    const o = fitToPace(order({ arrivedAt: iso(T0) }), 1.5);
    const s = settleEnergy(100, o, T0 + 21_000);
    expect(s.stamina).toBe(95);
    expect(liveStamina(s.stamina, s.order, T0 + 40_000)).toBe(liveStamina(100, o, T0 + 40_000));
  });
  it("meals run their steps faster too", () => {
    const phases = [{ ms: 40_000, everyMs: 10_000, dir: -1 as const }, { ms: 40_000, everyMs: 5_000, dir: 1 as const }];
    const o = fitToPace(order({ zone: "kitchen", energyTo: undefined, energyPhases: phases, arrivedAt: iso(T0) }), 2);
    expect(liveStamina(50, o, T0 + 20_000)).toBe(46);
    expect(liveStamina(50, o, T0 + 40_000)).toBe(54);
    expect(isCharging(50, o, T0 + 25_000)).toBe(true);
    const s = settleEnergy(50, o, T0 + 25_000);
    expect(liveStamina(s.stamina, s.order, T0 + 40_000)).toBe(54);
  });
  it("changing the speed halfway keeps what is done and shortens what is left", () => {
    const o = order({ arrivedAt: iso(T0 + 10_000) });
    const now = T0 + 40_000;
    const fast = repace(o, 2, now);
    expect(liveStamina(100, fast, now)).toBe(liveStamina(100, o, now));
    expect(Date.parse(fast.holdUntil) - now).toBe(45_000); // 90 s were left
    expect(fast.issuedAt).toBe(o.issuedAt); // still the same order for the page
    const back = repace(fast, 1, now);
    expect(Date.parse(back.holdUntil)).toBe(T0 + 130_000);
    expect(liveStamina(100, back, now + 30_000)).toBe(liveStamina(100, o, now + 30_000));
  });
  it("only the twin's own plans cost more AI calls at a faster speed", () => {
    expect(callsPerHour("calm", 1)).toBe(callsPerHour("calm"));
    expect(callsPerHour("calm", 1.25) - callsPerHour("calm")).toBe(2);
    expect(callsPerHour("calm", 1.5) - callsPerHour("calm")).toBe(4);
  });
});

describe("waiting and riding have their own labels", () => {
  const ride = (id: string, label: string, emoji: string, zone: string, withName: string | null = null) =>
    order({ zone, targetName: withName, label, action: { id, label, emoji, anim: "ride", seconds: 60, place: zone, targetName: withName } });
  const coaster = ride("ride_coaster", "ride the rollercoaster", "🎢", "funfair");
  it("in the queue, riding, and after the ride", () => {
    expect(orderStatus(coaster, true, "queue")).toBe("⏳ In the queue for the rollercoaster");
    expect(orderStatus(coaster, true, "ride")).toBe("🎢 Riding the rollercoaster");
    expect(orderStatus(coaster, true, "after")).toBe("✅ Rode the rollercoaster");
  });
  it("never claims a ride it can't see", () => {
    expect(orderStatus(coaster, true)).toBe("🎢 At THE ROLLERCOASTER");
  });
  it("names the friend, and works for bikes", () => {
    expect(orderStatus(ride("ride_coaster", "ride the rollercoaster", "🎢", "funfair", "Ravi"), true, "ride")).toBe("🎢 Riding the rollercoaster with Ravi");
    expect(orderStatus(ride("ride_bike", "ride a bike", "🚲", "bike_rack"), true, "ride")).toBe("🚲 Riding a bike");
  });
  it("a full place says what the twin waits for", () => {
    expect(orderStatus(order({ action: { id: "swim", label: "swim", emoji: "🏊", anim: "swim", seconds: 90, place: "pool", targetName: null } }), false, "wait"))
      .toBe("⏳ Waiting for a free spot at THE POOL");
  });
});
