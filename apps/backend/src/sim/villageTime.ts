import { REAL_TIME, lightAt, villageClock, villageMs, type Light, type VillageClock } from "@aivillage/shared";

/**
 * The village's clock on the server: the same one the page draws the sky with,
 * so twins talk about the light the player sees. In memory; speed.ts saves it.
 */
let clock: VillageClock = REAL_TIME;

export const currentClock = (): VillageClock => clock;
export function setClock(c: VillageClock): void {
  clock = c;
}

/** Village time at a real moment (ms). */
export const villageNow = (now: Date = new Date()): number => villageMs(clock, now.getTime());

export const isDarkAt = (now: Date): boolean => lightAt(villageNow(now)) === "dark";

/** Lines are read for up to about a minute after they are written: what the light does meanwhile. */
const LOOK_AHEAD_MS = 60_000;

const LIGHT_WORDS: Record<Light, string> = {
  dark: "dark outside, lit by the moon and the lamps",
  sunrise: "the sun is coming up, the light is still low",
  day: "bright daylight",
  sunset: "the sun is going down, the light is low"
};
const SOON: Record<Light, string> = {
  dark: "it is dark very soon", sunrise: "the sun comes up very soon", day: "it is full day very soon", sunset: "the sun starts to go down soon"
};

function partOfDay(ms: number): string {
  const hour = Number(villageClock(ms).slice(0, 2));
  if (hour < 5 || hour >= 22) return "night";
  if (hour < 12) return hour < 8 ? "early morning" : "morning";
  return hour < 17 ? "afternoon" : hour < 19 ? "early evening" : "evening";
}

/** For every prompt: what time it is and how light, as on the player's screen. */
export function timeLine(now: Date = new Date()): string {
  const ms = villageNow(now);
  const light = lightAt(ms);
  const next = lightAt(villageNow(new Date(now.getTime() + LOOK_AHEAD_MS)));
  const soon = next === light ? "" : ` (${SOON[next]})`;
  return `It is ${villageClock(ms)} in the village, ${partOfDay(ms)}, ${LIGHT_WORDS[light]}${soon}. Nobody talks about the hour or the light without a reason, but whatever is said about them, the sun, greetings or meals fits this hour (older notes and lines may be from another one).`;
}
