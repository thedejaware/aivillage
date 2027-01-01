// --- The village clock: one clock for the sky, the time on screen and what twins say ---

/** Full day/night cycle length (seconds). */
export const DAY_CYCLE_SECONDS = 1200;

/** How fast the village can live. Captions and AI moments keep real time. */
export const SPEEDS = [1, 1.25, 1.5] as const;
export type Speed = (typeof SPEEDS)[number];
export const isSpeed = (v: unknown): v is Speed => (SPEEDS as readonly unknown[]).includes(v);

/** Village time was `villageAt` at the real time `realAt`, and runs `speed` times as fast since then (ms). */
export interface VillageClock {
  speed: Speed;
  realAt: number;
  villageAt: number;
}

/** Normal speed, never changed: village time is the real time. */
export const REAL_TIME: VillageClock = { speed: 1, realAt: 0, villageAt: 0 };

export const villageMs = (clock: VillageClock, realNow: number): number => clock.villageAt + (realNow - clock.realAt) * clock.speed;

/** Another speed from `realNow` on; the time of day doesn't jump. */
export const withSpeed = (clock: VillageClock, speed: Speed, realNow: number): VillageClock => ({
  speed, realAt: realNow, villageAt: villageMs(clock, realNow)
});

const phaseAt = (ms: number) => ((ms / 1000) % DAY_CYCLE_SECONDS) / DAY_CYCLE_SECONDS; // 0 = midnight

/** 0 = deep night, 1 = noon. Days are longer than nights. */
export function daynessAt(ms: number): number {
  const raw = Math.sin((phaseAt(ms) - 0.25) * Math.PI * 2);
  return Math.min(1, Math.max(0, raw + 0.35));
}

/** Village time of day, "HH:MM". */
export function villageClock(ms: number): string {
  const minutes = Math.floor(phaseAt(ms) * 1440 + 1e-6);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export type Light = "dark" | "sunrise" | "day" | "sunset";
/** From here up the sky on screen is plain daylight (World.tsx: the sky's ramp ends at 0.6). */
const FULL_LIGHT = 0.6;

/** The light the sky on screen shows at this time. */
export function lightAt(ms: number): Light {
  const d = daynessAt(ms);
  if (d === 0) return "dark";
  if (d >= FULL_LIGHT) return "day";
  return phaseAt(ms) < 0.5 ? "sunrise" : "sunset";
}
