/**
 * Where the hands of a realistic body really go: a wave with the elbow down, a knife that touches
 * the board, a spoon that touches the pan. Everything else keeps the joint angles of pose.ts.
 * The avatar looks along +z and +x is its own left. Pure math, tested.
 */
import * as THREE from "three";
import { KITCHEN } from "../../../../lib/village/layout";
import type { AvatarPose } from "../types";
import { BOARD_SIZE, BOARD_Z, BURNER_Z, GRATE, KITCHEN_TOP, PAN_HANDLE } from "../../venues/placeProps";

type V3 = [number, number, number];
type BodyAnim = AvatarPose["anim"];
const TAU = Math.PI * 2;
const DOWN = new THREE.Vector3(0, -1, 0);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

// ---------------- what the cook sees in front (village units) ----------------

/** the cutting board: its top, and how far in front of the cook */
export const BOARD = { y: KITCHEN_TOP + 0.012, z: KITCHEN.prepZ - BOARD_Z, w: BOARD_SIZE.w, d: BOARD_SIZE.d };
/** the pan: the height of its floor, and how far in front */
export const PAN = { y: KITCHEN_TOP + GRATE + 0.006, z: KITCHEN.stoveZ - BURNER_Z, r: 0.07 };
/** the knife in the fist: blade edge below the grip, and the middle of the blade in front of it */
export const KNIFE = { edge: 0.022, middle: 0.085 };
/** from the fist to the tip of the wooden spoon, and the way it points */
export const SPOON = { length: 0.148, dir: new THREE.Vector3(0, -1, 0.45).normalize() };
/** middle of the fist, seen from the wrist of a hanging hand (Person.mounts + the prop's own place) */
const FIST = new THREE.Vector3(0, -0.068, 0.021);

// ---------------- cutting ----------------

export const CUTS = 10;
const CYCLE = 6, HZ = 2.2, CUT_END = CUTS / HZ;
const FIRST_CUT = -0.062, SLICE = 0.0105, FOOD_END = FIRST_CUT + CUTS * SLICE + 0.05;
/** x of the middle of slice j (1 = the first) before it falls */
export const sliceSlot = (j: number) => FIRST_CUT + SLICE * (j - 0.5);
/** slices end on a plate at the cook's right */
export const SLICE_PLATE_X = -0.215;

export interface Cut {
  /** the blade goes up and down now (else: slices are pushed away, a new piece comes) */
  cutting: boolean;
  grip: V3;
  /** nose of the knife down (+), radians */
  pitch: number;
  slices: number;
  /** what is left of the food, and the x of its cut end */
  length: number; end: number;
  /** x of the fingers that hold it */
  hold: number;
  /** 1 = the new piece is still at the cook's left, 0 = on the board */
  bring: number;
  /** slices right of this x have been pushed toward the plate (Infinity while cutting) */
  push: number;
}

/** The cutting work at time t: ten cuts, push the slices to the plate, take a new piece; 6 s, again and again. */
export function cutAt(t: number): Cut {
  const p = ((t % CYCLE) + CYCLE) % CYCLE;
  const y = BOARD.y + KNIFE.edge + 0.001, z = BOARD.z - KNIFE.middle;
  if (p < CUT_END) {
    const k = p * HZ, n = Math.floor(k + 1e-6), up = 0.5 - 0.5 * Math.cos(TAU * k);
    const x = FIRST_CUT + SLICE * (n + smooth((k - n - 0.2) / 0.6));
    const end = FIRST_CUT + SLICE * n;
    return { cutting: true, grip: [x, y + 0.046 * up, z], pitch: 0.1 * up, slices: n, length: FOOD_END - end, end, hold: Math.min(x + 0.055, FOOD_END - 0.012), bring: 0, push: Infinity };
  }
  const sweep = smooth((p - CUT_END) / 0.65), back = smooth((p - 5.25) / 0.7), last = FIRST_CUT + SLICE * CUTS;
  const x = mix(mix(last, SLICE_PLATE_X + 0.05, sweep), FIRST_CUT, back);
  // the other hand takes the end piece away and comes back with a new one
  const fresh = p > 5.08, bring = fresh ? 1 - smooth((p - 5.08) / 0.57) : smooth((p - 4.62) / 0.44);
  const end = fresh ? FIRST_CUT : last;
  return {
    cutting: false, grip: [x, y + 0.05 * Math.sin(Math.PI * back) + 0.004, z], pitch: 0, slices: fresh ? 0 : CUTS,
    length: FOOD_END - end, end, hold: fresh ? mix(FOOD_END - 0.012, FIRST_CUT + 0.055, smooth((p - 5.65) / 0.35)) : FOOD_END - 0.012, bring, push: fresh ? -Infinity : x - 0.012
  };
}

// ---------------- stirring ----------------

/** Tip of the spoon and the fist that holds it, at time t. */
export function spoonAt(t: number): { tip: V3; grip: V3 } {
  const w = TAU * 0.6 * t, r = 0.031, x = r * Math.cos(w), z = PAN.z + r * Math.sin(w), y = PAN.y + 0.014, d = SPOON.dir, L = SPOON.length;
  return { tip: [x, y, z], grip: [x - d.x * L, y - d.y * L, z - d.z * L] };
}

// ---------------- hands ----------------

export interface Reach {
  /** "floor": village units from the avatar's feet; "shoulder" / "ear": metres from the shoulder / ear of that side */
  from: "floor" | "shoulder" | "ear";
  /** where the wrist goes */
  at: V3;
  /** where the fist closes (things held) */
  grip?: V3;
  /** the way the fingers point, and the way the palm looks */
  fingers: V3; palm: V3;
  /** the side the elbow goes to */
  pole: V3;
}
type Side = "left" | "right";

/** Turn of a hand (or arm) from hanging straight down, palm to the body. */
export function handTurn(fingers: THREE.Vector3, palm: THREE.Vector3, side: Side): THREE.Quaternion {
  const y = fingers.clone().normalize().negate();
  const x = palm.clone().multiplyScalar(side === "right" ? 1 : -1);
  x.addScaledVector(y, -x.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
}

const V = (v: V3) => new THREE.Vector3(...v);
function holding(grip: V3, side: Side, fingers: V3, palm: V3, pole: V3): Reach {
  const at = V(grip).sub(FIST.clone().applyQuaternion(handTurn(V(fingers), V(palm), side)));
  return { from: "floor", at: [at.x, at.y, at.z], grip, fingers, palm, pole };
}

/** Hand targets of a movement, or null when pose.ts alone is fine. */
export function reachFor(anim: BodyAnim, t: number): { left?: Reach; right?: Reach } | null {
  switch (anim) {
    case "wave": {
      // upper arm a little out and forward, forearm up, the hand swings from the elbow
      const s = Math.sin(TAU * 1.5 * t), a = 0.3 * s + 0.12;
      return { right: {
        from: "shoulder", at: [-0.145 - 0.25 * Math.sin(a), -0.217 + 0.25 * Math.cos(a) * 0.98, 0.13],
        fingers: [-Math.sin(a + 0.15 * s), 1, 0.05], palm: [0.1, 0, 1], pole: [-0.55, -1, 0.1]
      } };
    }
    case "phone":
      return { right: { from: "ear", at: [-0.05, -0.085, 0.06], fingers: [0.3, 0.85, -0.4], palm: [1, -0.2, -0.1], pole: [-0.75, -1, 0.35] } };
    case "chop": {
      const c = cutAt(t), f: V3 = [-0.5, -0.62, 0.6], n = Math.hypot(...f), L = 0.08 / n;
      const tip: V3 = [c.hold + 0.1 * c.bring, BOARD.y + 0.022 + 0.05 * Math.sin(Math.PI * c.bring), BOARD.z + 0.008];
      return {
        right: holding(c.grip, "right", [0.35, -0.9, 0.3], [0.9, 0.35, 0.05], [-0.8, -0.7, -0.5]),
        left: { from: "floor", at: [tip[0] - f[0] * L, tip[1] - f[1] * L, tip[2] - f[2] * L], fingers: f, palm: [-0.3, -1, -0.35], pole: [0.9, -0.6, -0.4] }
      };
    }
    case "stir": {
      const h: V3 = [PAN_HANDLE.r * PAN_HANDLE.left, PAN.y + 0.032, PAN.z - PAN_HANDLE.r * PAN_HANDLE.near];
      return {
        right: holding(spoonAt(t).grip, "right", [0.4, -0.2, 0.9], [0.9, -0.1, -0.35], [-0.9, -0.7, -0.3]),
        left: holding(h, "left", [-0.1, -0.45, 0.8], [0, -1, -0.3], [0.9, -0.6, -0.4])
      };
    }
    default: return null;
  }
}

// ---------------- the arm ----------------

/**
 * Two-bone arm: shoulder at `from`, wrist to `to`, elbow toward `pole`. The elbow only bends like a real
 * one: the turn of each bone follows the plane of the arm (half of it at the shoulder, so the sleeve does not wring).
 */
export function bendArm(from: THREE.Vector3, to: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3) {
  const d = to.clone().sub(from), L = Math.max(Math.abs(l1 - l2) * 1.05, Math.min(d.length(), (l1 + l2) * 0.995));
  d.normalize();
  const side = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  const ca = Math.max(-1, Math.min(1, (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L)));
  const elbow = from.clone().addScaledVector(d, ca * l1).addScaledVector(side, Math.sqrt(1 - ca * ca) * l1);
  const wrist = from.clone().addScaledVector(d, L);
  const hinge = d.clone().cross(side);
  const turn = (dir: THREE.Vector3) => { const y = dir.clone().normalize().negate(); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(hinge, y, hinge.clone().cross(y))); };
  const u = elbow.clone().sub(from), f = wrist.clone().sub(elbow);
  const upper = new THREE.Quaternion().setFromUnitVectors(DOWN, u.clone().normalize()).slerp(turn(u), 0.5);
  return { elbow, wrist, upper, lower: turn(f) };
}

/** Roll a forearm half of the way to its hand, so the wrist does not wring. */
export function rollToHand(lower: THREE.Quaternion, hand: THREE.Quaternion): THREE.Quaternion {
  const dir = DOWN.clone().applyQuaternion(lower), x = new THREE.Vector3(1, 0, 0).applyQuaternion(hand);
  x.addScaledVector(dir, -x.dot(dir));
  if (x.lengthSq() < 1e-4) return lower.clone();
  x.normalize();
  const y = dir.clone().negate();
  const full = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
  return lower.clone().slerp(full, 0.5);
}
