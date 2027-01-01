import { describe, it, expect } from "vitest";
import { DEFAULT_APPEARANCE, DEFAULT_ZONES, findAction, type PlacePhase, type WorldState, type WorldTwinView } from "@aivillage/shared";
import { VillageSim, advance } from "../../lib/village/sim";
import { COASTER_RIDE_SECONDS } from "../../lib/village/layout";

const act = (id: string): WorldTwinView["order"] => {
  const a = findAction(id)!;
  return {
    kind: "act", zone: a.place!, targetName: null, label: a.label, issuedAt: "2027-01-01T00:00:00.000Z",
    action: { id, label: a.label, emoji: a.emoji, anim: a.anim, seconds: a.seconds, place: a.place, targetName: null }
  };
};
const at = (id: string, zone: string, order: WorldTwinView["order"]): WorldTwinView => {
  const z = DEFAULT_ZONES.find((x) => x.name === zone)!;
  return { id, name: id, colorHex: 0, col: z.col, row: z.row, say: null, flag: null, order, appearance: DEFAULT_APPEARANCE, isMain: false, pose: null, stamina: 100 };
};
const world = (...twins: WorldTwinView[]): WorldState => ({ zones: DEFAULT_ZONES, twins, structures: [] });

/** Every label change of one twin, with the real second it happened. */
function watch(twins: WorldTwinView[], id: string, seconds: number, speed = 1) {
  const phases: [string, PlacePhase | null][] = [];
  const labels: string[] = [];
  const sim = new VillageSim({ random: () => 0.5, ambient: false, onPhase: (who, p) => phases.push([who, p]) });
  sim.reconcile(world(...twins), 0);
  const clock = { current: 0 };
  const at: Record<string, number> = {};
  for (let real = 0; real < seconds; real += 1 / 30) {
    advance(sim, clock, 1 / 30, speed);
    const s = sim.twins.get(id)!.status ?? "";
    if (labels[labels.length - 1] !== s) { labels.push(s); at[s] = real; }
  }
  return { sim, labels, phases: phases.filter(([w]) => w === id).map(([, p]) => p), at };
}

const QUEUE = "⏳ In the queue for the rollercoaster";
const RIDE = "🎢 Riding the rollercoaster";

describe("waiting and riding are told apart", () => {
  it("rollercoaster: on the way, in the queue, riding, rode", () => {
    const r = watch([at("memo", "funfair", act("ride_coaster"))], "memo", COASTER_RIDE_SECONDS + 15);
    expect(r.labels).toEqual(["🚶 ride the rollercoaster", QUEUE, RIDE, "✅ Rode the rollercoaster"]);
    expect(r.phases).toEqual(["queue", "ride", "after"]);
  });
  it("the one who comes fifth stays in the queue while the others ride", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const { sim } = watch(ids.map((id) => at(id, "funfair", act("ride_coaster"))), "e", 20);
    const labels = ids.map((id) => sim.twins.get(id)!.status);
    expect(labels).toContain(RIDE);
    expect(sim.twins.get("e")!.status).not.toBe(RIDE);
    for (const l of labels.filter((x) => x !== RIDE)) expect(l).toBe(QUEUE);
  });
  it("a full place: waiting for a spot, not doing it", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const { sim } = watch(ids.map((id) => at(id, "pool", act("swim"))), "h", 15);
    const waiting = ids.map((id) => sim.twins.get(id)!).filter((t) => t.task?.phase === "wait");
    expect(waiting.length).toBeGreaterThan(0);
    for (const t of waiting) expect(t.status).toBe("⏳ Waiting for a free spot at THE POOL");
  });
  it("bike: riding, then off it", () => {
    const r = watch([at("memo", "bike_rack", act("ride_bike"))], "memo", 140);
    expect(r.labels.slice(-2)).toEqual(["🚲 Riding a bike", "✅ Rode a bike"]);
  });
});

describe("village speed on the map", () => {
  it.each([1.25, 1.5])("at %sx a ride is over that much sooner", (speed) => {
    const ride = (s: number) => {
      const { at: t } = watch([at("memo", "funfair", act("ride_coaster"))], "memo", COASTER_RIDE_SECONDS + 15, s);
      return [t[RIDE], t["✅ Rode the rollercoaster"]];
    };
    const [slow, fast] = [ride(1), ride(speed)];
    expect(slow[1] / fast[1]).toBeCloseTo(speed, 1);
    expect(slow[1] - slow[0]).toBeCloseTo(COASTER_RIDE_SECONDS, 0);
  });
  it("big steps are split, so nobody jumps past a corner at 1.5x", () => {
    const steps: number[] = [];
    const clock = { current: 0 };
    advance({ step: (_: number, dt: number) => { steps.push(dt); } }, clock, 0.1, 1.5);
    expect(Math.max(...steps)).toBeLessThanOrEqual(0.1);
    expect(clock.current).toBeCloseTo(0.15, 6);
  });
});
