import { ZONE_DISPLAY, ZONE_TAGLINE, isWalking, type Twin } from "@aivillage/shared";

/** Where a twin's body is: on the way somewhere, `locationZone` is already where it is going. */
export function placeNow(t: Twin, now: Date): string {
  return isWalking(t.order, now) ? t.pose?.zone ?? t.locationZone : t.locationZone;
}

/** For the AI that writes a talk: where the two stand, so they don't admire the vegetables on the rollercoaster. */
export function bothAtLine(a: string, b: string, zone: string): string {
  const about = ZONE_TAGLINE[zone];
  return `${a} and ${b} are both at ${ZONE_DISPLAY[zone] ?? zone} right now${about ? ` (${about})` : ""}. When they mention what is around them it is this place; they never speak as if they were at another place (they may talk about going somewhere).`;
}
