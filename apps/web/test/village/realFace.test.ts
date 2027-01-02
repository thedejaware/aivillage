import { describe, expect, it } from "vitest";
import {
  BLUSH, BROWS, DEFAULT_APPEARANCE, EYE_COLORS, EYE_SHAPES, FACES, FACE_SHAPES, FACIAL_HAIR, LASHES, LIP_COLORS, MOUTHS, NOSES, type Appearance
} from "@aivillage/shared";
import { MOUTH_MOOD, SPOTS, faceSettings, lipHeight } from "../../components/village/avatar/real/face";

const base: Appearance = { ...DEFAULT_APPEARANCE, face: "smile", faceShape: "oval", eyeShape: "almond", eyeColor: "brown", brows: "natural", lashes: "natural", nose: "straight", mouth: "natural", lipColor: "natural", blush: "soft", facialHair: "none" };
const settings = (over: Partial<Appearance>) => JSON.stringify(faceSettings({ ...base, ...over }));

describe("the Face tab changes a realistic face", () => {
  const TABS: [keyof Appearance, { id: string }[]][] = [
    ["face", FACES], ["faceShape", FACE_SHAPES], ["eyeShape", EYE_SHAPES], ["eyeColor", EYE_COLORS], ["brows", BROWS], ["lashes", LASHES],
    ["nose", NOSES], ["mouth", MOUTHS], ["lipColor", LIP_COLORS], ["blush", BLUSH], ["facialHair", FACIAL_HAIR]
  ];
  for (const [key, options] of TABS) {
    it(`every choice of ${key} gives a different face`, () => {
      expect(new Set(options.map((o) => settings({ [key]: o.id }))).size).toBe(options.length);
    });
  }

  it("the plain face keeps the shape of the model", () => {
    const f = faceSettings(base);
    expect(f.shape).toEqual([0, 0, 0, 0]);
    expect(f.eye).toEqual([1, 1, 0, 0]);
    expect(f.nose).toEqual([1, 0, 0, 0]);
    expect(f.mouth.slice(0, 2)).toEqual([1, 1]);
  });

  it("face shapes differ enough to see in the preview (0.8 pixels per mm), but stay human", () => {
    const jaw = (id: string) => { const f = faceSettings({ ...base, faceShape: id }); return 72 * (1 + f.shape[0] + f.shape[2] + f.skull[0]); };
    const height = (id: string) => { const f = faceSettings({ ...base, faceShape: id }); return 1000 * f.shape[1] + 110 * f.skull[1]; };
    expect(jaw("square") - jaw("heart")).toBeGreaterThan(13); // mm on each side
    expect(jaw("square")).toBeLessThan(72 * 1.13); // never a box
    expect(jaw("round") - jaw("long")).toBeGreaterThan(12);
    expect(height("long") - height("round")).toBeGreaterThan(14);
    for (const s of FACE_SHAPES) { const f = faceSettings({ ...base, faceShape: s.id }); for (const v of f.shape) expect(Math.abs(v)).toBeLessThan(0.35); for (const v of f.skull) expect(Math.abs(v)).toBeLessThan(0.2); }
    for (const s of EYE_SHAPES) { const [x, y] = faceSettings({ ...base, eyeShape: s.id }).eye; expect(Math.min(x, y)).toBeGreaterThan(0.6); expect(Math.max(x, y)).toBeLessThan(1.45); }
  });

  it("full lips are fuller on every head, but never thicker than 2.1 cm on the heads in use", () => {
    for (const [who, s] of Object.entries(SPOTS)) {
      const model = s.lips[0] + s.lips[1], full = model * lipHeight(who as keyof typeof SPOTS, faceSettings({ ...base, mouth: "full" }).mouth[1]);
      expect(full, who).toBeLessThan(who.startsWith("film") ? 0.0211 : 0.0271);
      expect(full, who).toBeGreaterThan(model * 1.2);
      expect(lipHeight(who as keyof typeof SPOTS, 0.4)).toBe(0.4);
    }
  });

  it("expressions do what their icons show", () => {
    const f = (face: string) => faceSettings({ ...base, face });
    expect(f("bright").open).toBeGreaterThan(0.5); // a big open smile
    expect(f("cheeky").tongue).toBe(1);
    expect(f("sleepy").lids).toBeGreaterThan(0.5);
    expect(f("shy").happy).toBe(1); // eyes smile closed
    expect(f("serious").brows[1]).toBeLessThan(-0.003); // inner ends of the brows down
    expect(f("smile")).toMatchObject({ open: 0, tongue: 0, happy: 0 });
  });

  it("a calm face is not a sad face", () => {
    // -0.62 is the straight mouth of these heads, below it the corners go down
    expect(faceSettings({ ...base, face: "calm" }).mouth[2]).toBeGreaterThan(-0.4);
    expect(faceSettings({ ...base, face: "calm" }).lids).toBeLessThan(0.25);
  });

  it("an unknown saved value falls back to the plain face", () => {
    expect(settings({ nose: "???", mouth: "", brows: "x", eyeShape: "y", faceShape: "z" })).toBe(settings({}));
  });

  it("a wink closes one eye, a sleepy face half closes both", () => {
    expect(faceSettings({ ...base, face: "wink" }).wink).toBe(1);
    expect(faceSettings({ ...base, face: "sleepy" }).lids).toBeGreaterThan(0.2);
    expect(faceSettings(base)).toMatchObject({ wink: 0, lids: 0 });
  });

  it("has a mouth for every mood of the movements", () => {
    expect(MOUTH_MOOD.frown.curve).toBeLessThan(MOUTH_MOOD.flat.curve);
    expect(MOUTH_MOOD.flat.curve).toBeLessThan(0);
    expect(MOUTH_MOOD.pucker.pucker).toBe(1);
  });
});
