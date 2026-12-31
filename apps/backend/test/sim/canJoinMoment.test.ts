import { describe, it, expect, afterEach } from "vitest";
import type { OwnerOrder, Twin } from "@aivillage/shared";
import { canJoinMoment } from "../../src/sim/activity.js";
import { claimTwins, releaseTwins } from "../../src/sim/twinLocks.js";

const NOW = new Date("2026-10-24T12:00:00Z");
const later = new Date(NOW.getTime() + 60_000).toISOString();

function twin(over: Partial<Twin> = {}): Twin {
  return {
    id: "t1", ownerUserId: null, role: "villager", name: "Sena", persona: "", traits: [], goals: [],
    skills: { building: 0, coding: 0, art: 0, social: 0 }, reputation: 0, locationZone: "maker_space",
    energy: 5, stamina: 80, order: null, ...over
  } as unknown as Twin;
}
const order = (o: Partial<OwnerOrder>): OwnerOrder =>
  ({ kind: "act", zone: "maker_space", targetName: null, label: "x", issuedAt: NOW.toISOString(), holdUntil: later, ...o }) as OwnerOrder;

describe("canJoinMoment", () => {
  afterEach(() => releaseTwins(["t1"]));

  it("a free, rested villager can", () => {
    expect(canJoinMoment(twin(), NOW)).toBe(true);
    expect(canJoinMoment(twin({ order: order({ auto: true }) }), NOW)).toBe(true); // its own café visit
  });

  it("not the player's twin, a claimed twin, a player-ordered, asleep or tired twin", () => {
    expect(canJoinMoment(twin({ role: "main", ownerUserId: "u1" }), NOW)).toBe(false);
    claimTwins(["t1"]);
    expect(canJoinMoment(twin(), NOW)).toBe(false);
    releaseTwins(["t1"]);
    expect(canJoinMoment(twin({ order: order({}) }), NOW)).toBe(false);
    expect(canJoinMoment(twin({ locationZone: "home", order: order({ auto: true, zone: "home" }) }), NOW)).toBe(false);
    expect(canJoinMoment(twin({ stamina: 10 }), NOW)).toBe(false);
  });
});
