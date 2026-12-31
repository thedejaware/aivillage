import type { WorldTwinView } from "@aivillage/shared";

type Order = WorldTwinView["order"];

/** Which order this is (arriving doesn't make it another one). */
export const orderKeyOf = (o: Order): string => (o ? `${o.kind}:${o.zone}:${o.targetName ?? ""}:${o.issuedAt ?? ""}` : "");

/**
 * How far my twin's order is. `arrivedKey` / `talkingKey` are what this page saw
 * itself; a new page (back from Settings) saw nothing yet and takes the server's word.
 */
export function orderProgress(order: Order, arrivedKey: string, talkingKey: string): { arrived: boolean; talking: boolean; issuedAt: number | null } {
  if (!order) return { arrived: false, talking: false, issuedAt: null };
  const key = orderKeyOf(order);
  const seen = arrivedKey === key;
  return {
    arrived: seen || Boolean(order.arrivedAt),
    // the talk starts on arrival, so a page that came later finds them talking
    talking: talkingKey === key || (!seen && order.kind === "talk_to" && Boolean(order.arrivedAt)),
    issuedAt: order.issuedAt ? Date.parse(order.issuedAt) : null
  };
}
