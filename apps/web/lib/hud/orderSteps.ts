import type { PerformedAction, PlacePhase } from "@aivillage/shared";

export interface TrackedOrder {
  kind: "go" | "talk_to" | "stay" | "act";
  label: string;
  zone: string;
  targetName: string | null;
  action?: PerformedAction | null;
}

export interface Step { icon: string; label: string }

const isCoaster = (o: TrackedOrder) => o.action?.id === "ride_coaster";

/** The steps of an order, as the tracker shows them. */
export function stepsFor(order: TrackedOrder, phase: PlacePhase | null): Step[] {
  if (order.kind === "stay") return [{ icon: "💬", label: "Asked" }, { icon: "📍", label: "Staying" }];
  if (order.kind === "talk_to") {
    return [
      { icon: "💬", label: "Asked" },
      { icon: "🚶", label: "Walking" },
      { icon: "👀", label: `Found ${order.targetName ?? "them"}` },
      { icon: "💬", label: "Talking" }
    ];
  }
  if (order.kind === "act" && order.action) {
    const a = order.action;
    const there: Step = isCoaster(order) ? { icon: "⏳", label: "In the queue" }
      : phase === "wait" ? { icon: "⏳", label: "Waiting for a spot" }
        : { icon: a.targetName ? "👀" : "📍", label: a.targetName ? `Found ${a.targetName}` : "Arrived" };
    return [
      { icon: "💬", label: "Asked" },
      { icon: "🚶", label: "Walking" },
      there,
      a.refused ? { icon: "🙅", label: `${a.targetName ?? "They"} said no` } : { icon: a.emoji, label: isCoaster(order) ? "Riding" : a.label }
    ];
  }
  return [
    { icon: "💬", label: "Asked" },
    { icon: "🚶", label: "Walking" },
    { icon: "📍", label: "Arrived" },
    { icon: "✨", label: "Hanging out" }
  ];
}

/** Index of the step in progress; everything before it is done (past the last one = all done). */
export function currentStep(order: TrackedOrder, arrived: boolean, talking: boolean, phase: PlacePhase | null): number {
  if (order.kind === "stay") return 1;
  if (order.kind === "talk_to") return talking ? 3 : arrived ? 2 : 1;
  if (phase === "after") return 4;
  if (phase === "ride") return 3;
  if (phase === "wait" || phase === "queue") return 2;
  // at the rollercoaster, not seen riding: still waiting for it
  return arrived ? (isCoaster(order) ? 2 : 3) : 1;
}
