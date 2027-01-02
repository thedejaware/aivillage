import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { bendArm, cutAt, handTurn, reachFor, spoonAt, BOARD, PAN, KNIFE } from "../../components/village/avatar/real/reach";
import { UNIT } from "../../components/village/avatar/real/fit";
import { KITCHEN_TOP } from "../../components/village/venues/placeProps";
import { COASTER_RIDE_SECONDS } from "../../lib/village/layout";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const sweep = (to: number, step = 0.02) => Array.from({ length: Math.round(to / step) }, (_, i) => i * step);

describe("bending a real arm", () => {
  const from = V(-0.18, 1.4, 0), upper = 0.27, lower = 0.25;

  it("keeps both bone lengths, reaches the target and puts the elbow on the asked side", () => {
    const to = V(-0.1, 1.1, 0.3);
    const a = bendArm(from, to, upper, lower, V(-1, -1, 0));
    expect(a.elbow.distanceTo(from)).toBeCloseTo(upper, 5);
    expect(a.wrist.distanceTo(a.elbow)).toBeCloseTo(lower, 5);
    expect(a.wrist.distanceTo(to)).toBeLessThan(1e-5);
    const straight = from.clone().lerp(to, 0.5);
    expect(a.elbow.y).toBeLessThan(straight.y);
  });

  it("stretches toward a target that is too far, and never breaks", () => {
    const a = bendArm(from, V(0, 0, 3), upper, lower, V(0, -1, 0));
    expect(a.wrist.distanceTo(from)).toBeLessThanOrEqual(upper + lower);
    expect(Number.isFinite(a.upper.x + a.lower.x + a.elbow.x)).toBe(true);
  });

  it("turns the bones so a hanging arm points along them", () => {
    const a = bendArm(from, V(-0.1, 1.1, 0.3), upper, lower, V(-1, -1, 0));
    const dir = V(0, -1, 0).applyQuaternion(a.lower);
    expect(dir.angleTo(a.wrist.clone().sub(a.elbow))).toBeLessThan(1e-3);
  });
});

describe("waving", () => {
  const shoulder = V(-0.18, 1.4, 0);
  it("holds the forearm up with the elbow low, and the open hand to the front", () => {
    const xs: number[] = [];
    for (const t of sweep(3)) {
      const r = reachFor("wave", t)!.right!;
      expect(r.from).toBe("shoulder");
      const a = bendArm(shoulder, shoulder.clone().add(V(...r.at)), 0.27, 0.25, V(...r.pole));
      const fore = a.wrist.clone().sub(a.elbow).normalize();
      expect(a.elbow.y).toBeLessThan(shoulder.y); // not a wing
      expect(fore.y).toBeGreaterThan(0.8); // forearm up
      const palm = V(1, 0, 0).applyQuaternion(handTurn(V(...r.fingers), V(...r.palm), "right"));
      expect(palm.z).toBeGreaterThan(0.8);
      xs.push(a.wrist.x);
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.08); // it really waves
  });
});

describe("a phone call", () => {
  it("keeps the phone at the head, with the elbow down", () => {
    const r = reachFor("phone", 1)!.right!;
    expect(r.from).toBe("ear");
    const ear = V(0.09, 0.13, 0.04); // seen from the right shoulder
    const a = bendArm(V(0, 0, 0), ear.clone().add(V(...r.at)), 0.27, 0.25, V(...r.pole));
    const fist = a.wrist.clone().addScaledVector(V(...r.fingers).normalize(), 0.1);
    expect(fist.distanceTo(ear)).toBeLessThan(0.06);
    expect(a.elbow.y).toBeLessThan(-0.1);
  });
});

describe("cutting food at the counter", () => {
  it("has a worktop at a real height (85 to 95 cm)", () => {
    expect(KITCHEN_TOP / UNIT).toBeGreaterThan(0.85);
    expect(KITCHEN_TOP / UNIT).toBeLessThan(0.95);
  });

  it("the blade comes down to the board and goes up over the food, always above the board", () => {
    const lows = sweep(18).map((t) => cutAt(t)).filter((c) => c.cutting).map((c) => c.grip[1] - KNIFE.edge - BOARD.y);
    expect(Math.min(...lows)).toBeGreaterThan(-0.001);
    expect(Math.min(...lows)).toBeLessThan(0.004);
    expect(Math.max(...lows)).toBeGreaterThan(0.03);
  });

  it("the blade is over the board and the food is under it", () => {
    for (const t of sweep(18)) {
      const c = cutAt(t);
      if (!c.cutting) continue;
      expect(Math.abs(c.grip[0])).toBeLessThan(BOARD.w / 2);
      const z = c.grip[2] + KNIFE.middle;
      expect(Math.abs(z - BOARD.z)).toBeLessThan(0.01);
    }
  });

  it("both hands are in reach of a real arm, without stretching it", () => {
    for (const side of ["left", "right"] as const) for (const t of sweep(6)) {
      const at = reachFor("chop", t)![side]!.at, shoulder = V(side === "left" ? 0.11 : -0.11, 0.86, 0.03);
      expect(shoulder.distanceTo(V(...at)), `${side} ${t}`).toBeLessThan((0.27 + 0.25) * UNIT * 0.97);
    }
  });

  it("the food gets shorter and the slices get more; then a new piece comes", () => {
    const a = cutAt(0.1), b = cutAt(4.2), c = cutAt(6.1);
    expect(b.slices).toBeGreaterThan(a.slices + 5);
    expect(b.length).toBeLessThan(a.length);
    expect(c.slices).toBeLessThan(2);
    expect(c.length).toBeCloseTo(a.length, 1);
  });

  it("the other hand holds the food and the blade never comes near its fingers", () => {
    for (const t of sweep(18)) {
      const c = cutAt(t);
      if (c.cutting) expect(c.hold - c.grip[0]).toBeGreaterThan(0.02);
    }
  });
});

describe("stirring at the stove", () => {
  it("the spoon tip makes circles inside the pan, just over its floor", () => {
    const xs: number[] = [], zs: number[] = [];
    for (const t of sweep(4)) {
      const s = spoonAt(t);
      const d = Math.hypot(s.tip[0], s.tip[2] - PAN.z);
      expect(d).toBeLessThan(PAN.r - 0.015);
      expect(s.tip[1] - PAN.y).toBeGreaterThan(0);
      expect(s.tip[1] - PAN.y).toBeLessThan(0.03);
      xs.push(s.tip[0]); zs.push(s.tip[2]);
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.04);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.04);
  });

  it("the left hand holds the handle of the pan", () => {
    const l = reachFor("stir", 1)!.left!;
    expect(l.from).toBe("floor");
    const d = Math.hypot(l.grip![0], l.grip![2] - PAN.z);
    expect(d).toBeGreaterThan(PAN.r + 0.03);
    expect(d).toBeLessThan(PAN.r + 0.13);
    expect(l.grip![0]).toBeGreaterThan(0); // his own left side
  });
});

it("leaves every other movement to the normal rig", () => {
  for (const a of ["idle", "sit", "dance", "eat", "read"] as const) expect(reachFor(a, 1)).toBeNull();
});

it("one roller coaster ride takes 32 seconds: 1.25 times faster than before", () => {
  expect(COASTER_RIDE_SECONDS).toBe(40 / 1.25);
});
