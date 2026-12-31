import { describe, it, expect } from "vitest";
import { focusPoint, zoneCenter } from "../../lib/village/layout";

describe("focusPoint: where the camera flies to", () => {
  const twins = new Map([["t1", { x: 2, z: -3 }]]);
  it("a twin: where it stands", () => expect(focusPoint({ id: "t1" }, twins)).toEqual({ x: 2, z: -3 }));
  it("a place: its centre", () => expect(focusPoint({ zone: "cinema" }, twins)).toEqual(zoneCenter("cinema")));
  it("a twin or place that isn't there: nowhere", () => {
    expect(focusPoint({ id: "gone" }, twins)).toBeNull();
    expect(focusPoint({ zone: "moon" }, twins)).toBeNull();
  });
});
