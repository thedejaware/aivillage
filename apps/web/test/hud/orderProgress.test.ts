import { describe, it, expect } from "vitest";
import { orderKeyOf, orderProgress } from "../../lib/hud/orderProgress";

const order = { kind: "talk_to" as const, zone: "garden", targetName: "Ravi", label: "Going to talk to Ravi", issuedAt: "2026-12-31T12:00:00.000Z" };
const key = orderKeyOf(order);

describe("orderProgress: what the tracker shows", () => {
  it("follows what this page saw", () => {
    expect(orderProgress(order, "", "")).toMatchObject({ arrived: false, talking: false });
    expect(orderProgress(order, key, "")).toMatchObject({ arrived: true, talking: false });
    expect(orderProgress(order, key, key)).toMatchObject({ arrived: true, talking: true });
    expect(orderProgress(null, "", "")).toEqual({ arrived: false, talking: false, issuedAt: null });
  });
  it("a new page (back from Settings) starts where the twin really is, with the real time", () => {
    const there = { ...order, arrivedAt: "2026-12-31T12:00:20.000Z" };
    expect(orderProgress(there, "", "")).toEqual({ arrived: true, talking: true, issuedAt: Date.parse(order.issuedAt) });
    expect(orderProgress({ ...there, kind: "go", targetName: null }, "", "")).toMatchObject({ arrived: true, talking: false });
  });
  it("arriving doesn't make it another order", () => {
    expect(orderKeyOf({ ...order, arrivedAt: "2026-12-31T12:00:20.000Z" })).toBe(key);
  });
});
