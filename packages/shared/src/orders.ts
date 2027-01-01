import type { PerformedAction } from "./actions.js";
import type { Dish } from "./dishes.js";
import type { EnergyPhase } from "./energy.js";

// --- Owner orders: the owner tells their twin what to do, and it DOES it ---

/** A command extracted from an owner's chat message (by Claude tool use or the rule parser). */
export type TwinCommand =
  | { type: "go"; zone: string }
  /** message = something to pass on ("tell Mom dinner is ready") */
  | { type: "talk_to"; targetName: string; message?: string }
  /** "convince Sena to go to the cinema": walk over and try, live, line by line */
  /** trip = where the two should go together ("take Sena to the garden"); after a no the twin goes alone */
  | { type: "persuade"; targetName: string; goal: string; trip?: TwinCommand }
  | { type: "stay" }
  | { type: "free" }
  /** do an action from the catalogue (or a mime); target = partner for social actions */
  | { type: "act"; action: string; target: string | null; label?: string; emoji?: string; dish?: Dish };

export type OrderKind = "go" | "talk_to" | "stay" | "act";

/**
 * The twin's current owner order. While it is active the autonomous world
 * clock leaves the twin alone and other twins come to it instead of dragging it away.
 */
export interface OwnerOrder {
  kind: OrderKind;
  /** where the twin should be (for talk_to: where the target was when ordered) */
  zone: string;
  targetName: string | null;
  /** short human status, e.g. "Heading to THE CAFÉ" */
  label: string;
  issuedAt: string; // ISO
  holdUntil: string; // ISO
  /** kind "act": what to perform once there */
  action?: PerformedAction | null;
  /** kind "talk_to": a message to pass on */
  message?: string | null;
  /** kind "talk_to": what the twin wants to convince the other of (a persuasion) */
  goal?: string | null;
  /** kind "talk_to": the trip it is asking for; done alone when the other says no */
  trip?: TwinCommand;
  /** what Recent Life tells once this is over and really happened; `also` = a twin that remembers it too */
  story?: { text: string; also?: string };
  /** the player's other orders from the same message, started one by one when this one is over */
  next?: TwinCommand[];
  /** chosen by the twin's own AI (not an order from the player) */
  auto?: boolean;
  /** energy this activity moves toward, one point at a time after arrival (see energy.ts) */
  energyTo?: number | null;
  /** when a client saw the twin arrive (ISO); energy starts changing then */
  arrivedAt?: string | null;
  /** energy steps with their own rates (the kitchen: cook, carry, eat); wins over energyTo */
  energyPhases?: EnergyPhase[] | null;
  /** village speed this order's times are made for (absent = normal speed); see fitToPace */
  pace?: number;
}

/** How long an owner order overrides the twin's autonomous life. */
export const ORDER_HOLD_MS = 10 * 60 * 1000;
/** An action order holds the twin only for the walk + the performance. */
export const ACT_HOLD_MS = 90 * 1000;

/** A walk over to talk isn't sped up: its hold covers the talk, and the lines are read at normal speed. */
const keepsRealTime = (o: OwnerOrder) => o.kind === "talk_to";

/** A new order (written for normal speed) made for the village's speed: at 2x it holds the twin half as long. */
export function fitToPace(order: OwnerOrder, speed: number): OwnerOrder {
  if (speed === 1 || order.pace || keepsRealTime(order)) return order;
  const from = Date.parse(order.issuedAt);
  return { ...order, pace: speed, holdUntil: new Date(from + (Date.parse(order.holdUntil) - from) / speed).toISOString() };
}

/** The speed changed halfway: what is done stays done, what is left goes at the new speed. */
export function repace(order: OwnerOrder, speed: number, now: number): OwnerOrder {
  const old = order.pace ?? 1;
  if (old === speed || keepsRealTime(order)) return order;
  const move = (iso: string) => new Date(now + ((Date.parse(iso) - now) * old) / speed).toISOString();
  return { ...order, pace: speed, holdUntil: move(order.holdUntil), ...(order.arrivedAt ? { arrivedAt: move(order.arrivedAt) } : {}) };
}

/** Still on its way: the order's place is where it is going, not where it is. */
export function isWalking(order: OwnerOrder | null | undefined, now: Date): boolean {
  return Boolean(order && order.kind !== "stay" && !order.arrivedAt && isOrderActive(order, now));
}

export function isOrderActive(order: OwnerOrder | null | undefined, now: Date): boolean {
  if (!order) return false;
  return Date.parse(order.holdUntil) > now.getTime();
}
