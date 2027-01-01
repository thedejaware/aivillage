import { describe, it, expect } from "vitest";
import { findAction, type PlacePhase } from "@aivillage/shared";
import { currentStep, stepsFor, type TrackedOrder } from "../../lib/hud/orderSteps";

const act = (id: string): TrackedOrder => {
  const a = findAction(id)!;
  return { kind: "act", label: a.label, zone: a.place!, targetName: null, action: { id, label: a.label, emoji: a.emoji, anim: a.anim, seconds: a.seconds, place: a.place, targetName: null } };
};
const now = (o: TrackedOrder, arrived: boolean, phase: PlacePhase | null) => stepsFor(o, phase)[currentStep(o, arrived, false, phase)]?.label ?? "all done";

describe("the tracker under the map", () => {
  it("rollercoaster: queue and ride are two steps", () => {
    const o = act("ride_coaster");
    expect(stepsFor(o, null).map((s) => s.label)).toEqual(["Asked", "Walking", "In the queue", "Riding"]);
    expect(now(o, false, null)).toBe("Walking");
    expect(now(o, true, "queue")).toBe("In the queue");
    expect(now(o, true, null)).toBe("In the queue");
    expect(now(o, true, "ride")).toBe("Riding");
    expect(now(o, true, "after")).toBe("all done");
  });
  it("a full place shows the waiting", () => {
    expect(now(act("swim"), false, "wait")).toBe("Waiting for a spot");
    expect(now(act("swim"), true, null)).toBe("swim");
  });
  it("other orders are as before", () => {
    const go: TrackedOrder = { kind: "go", label: "x", zone: "plaza", targetName: null };
    expect(now(go, false, null)).toBe("Walking");
    expect(now(go, true, null)).toBe("Hanging out");
    const talk: TrackedOrder = { ...go, kind: "talk_to", targetName: "Ravi" };
    expect(stepsFor(talk, null)[currentStep(talk, true, true, null)].label).toBe("Talking");
  });
});
