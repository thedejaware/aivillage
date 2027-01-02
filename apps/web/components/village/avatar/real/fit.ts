/** Sizes that connect the realistic bodies (metres) to the village (a twin is about 1.05 high). Pure math, tested. */

/** village units per metre of a realistic body */
export const UNIT = 0.62;
/** the realistic legs are longer, so they ride a bigger bike */
export const BIKE_BIG = 1.25;
/** Height of the middle of the face above the floor, in village units at body scale 1 (camera close-ups aim here). */
export const FACE_Y = { man: 1.51 * UNIT, woman: 1.465 * UNIT } as const;
/** saddle top and handlebar of the bike model (Props.tsx), before BIKE_BIG */
export const BIKE_SEAT_TOP = 0.239;
export const BIKE_BAR = { y: 0.49, z: 0.285 } as const;
/** the floor is a little above the body's origin when a twin sits on a chair (see bodyLift in sim.ts) */
const FLOOR = 0.02 / UNIT;

/**
 * Knee bend for a seated leg: if the foot would go through the floor, the shin leans forward until the sole rests on it.
 * All lengths in metres; `thighPitch` and the result in radians, like the rig.
 */
export function kneeForFloor(thighPitch: number, knee: number, hipY: number, thigh: number, shin: number, ankle: number): number {
  const kneeY = hipY - thigh * Math.cos(thighPitch);
  const room = (kneeY - ankle - FLOOR) / shin;
  const now = Math.cos(thighPitch - knee);
  if (now <= room) return knee;
  return thighPitch - Math.acos(Math.max(0.2, Math.min(1, room)));
}
