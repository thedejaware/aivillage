import { momentDelayMs, type Chattiness, type LlmClient } from "@aivillage/shared";

/**
 * "My twin first": the village lives while the player watches — and pauses when
 * the app is closed (nothing runs in the background, nobody's AI key is spent
 * offline). Two timers run side by side: a "moment" among the other twins (a
 * talk, a persuasion, an invitation to the player's twin, a big move) and one
 * the player's own twin starts by itself. Each waits a random 2–5 minutes at
 * calm (shorter when busier), and the wait does not run down while nobody watches.
 */

export type MomentSide = "others" | "main";

export interface WorldClockOptions {
  /** is any browser showing the village right now? */
  isWatched: () => boolean;
  /** the player's AI, or null when none is set up yet */
  getLlm: () => Promise<LlmClient | null>;
  getChattiness: () => Promise<Chattiness>;
  /** start one moment (it may send twins walking; the talk itself starts on arrival) */
  runMoment: (side: MomentSide, llm: LlmClient, chattiness: Chattiness) => Promise<void>;
  now?: () => Date;
  random?: () => number;
  /** how often the clock looks (no AI unless a moment is due) */
  tickMs?: number;
  /** false in tests: they call tick() by hand */
  autoStart?: boolean;
}

export interface WorldClock {
  stop(): void;
  /** One look now (also used by tests). */
  tick(): Promise<void>;
}

const SIDES: MomentSide[] = ["others", "main"];

export function startWorldClock(opts: WorldClockOptions): WorldClock {
  const now = opts.now ?? (() => new Date());
  const random = opts.random ?? Math.random;
  const tickMs = opts.tickMs ?? 5_000;
  const startedAt = now().getTime();
  /** when each side's next moment is due (set on the first look, from the start time) */
  const due: Record<MomentSide, number | null> = { others: null, main: null };
  let running = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const nextWait = async (): Promise<number> => {
    try {
      return momentDelayMs(await opts.getChattiness(), random);
    } catch {
      return momentDelayMs("calm", random);
    }
  };

  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (const side of SIDES) if (due[side] === null) due[side] = startedAt + (await nextWait());
      if (!opts.isWatched()) {
        // paused: the waits stand still
        for (const side of SIDES) due[side]! += tickMs;
        return;
      }
      const llm = await opts.getLlm();
      if (!llm) return; // no AI set up yet
      const t = now().getTime();
      for (const side of SIDES) {
        if (t < due[side]!) continue;
        if (!opts.isWatched()) break; // the tab closed during the first one: no more AI
        try {
          await opts.runMoment(side, llm, await opts.getChattiness());
        } catch (e) {
          console.error(`village moment (${side}) failed:`, e);
        }
        due[side] = now().getTime() + (await nextWait());
      }
    } catch (e) {
      // e.g. the settings could not be read: the next look tries again
      console.error("world clock tick failed:", e);
    } finally {
      running = false;
    }
  };

  const loop = async () => {
    if (stopped) return;
    await tick();
    if (!stopped) timer = setTimeout(() => void loop(), tickMs);
  };
  if (opts.autoStart !== false) timer = setTimeout(() => void loop(), tickMs);

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
    tick
  };
}
