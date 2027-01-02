import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, HAIRSTYLES, HEADS, OUTFITS, SKIN_TONES, randomAppearance, withGender } from "@aivillage/shared";
import { modelsFor, realLook } from "../../components/village/avatar/real/look";
import { UNIT, kneeForFloor } from "../../components/village/avatar/real/fit";

const look = (over: Partial<typeof DEFAULT_APPEARANCE>) => realLook({ ...DEFAULT_APPEARANCE, ...over });

describe("which parts a saved look uses", () => {
  it("gives men and women their own body", () => {
    expect(realLook(withGender(DEFAULT_APPEARANCE, "male")).body).toBe("man");
    expect(realLook(withGender(DEFAULT_APPEARANCE, "female")).body).toBe("woman");
  });

  it("picks a non-binary body from the other choices", () => {
    expect(look({ gender: "nonbinary", facialHair: "none", build: "slim" }).body).toBe("woman");
    expect(look({ gender: "nonbinary", facialHair: "stubble" }).body).toBe("man");
  });

  it("every hair style looks different from all the others", () => {
    const seen = HAIRSTYLES.map((h) => { const l = look({ hair: h.id }); return `${l.hair}|${l.cut}|${l.buzz}`; });
    expect(new Set(seen).size).toBe(HAIRSTYLES.length);
  });

  it("every outfit looks different from all the others", () => {
    const seen = OUTFITS.map((o) => { const l = look({ outfit: o.id }); return `${l.top}|${l.legs}|${l.sleeves}|${l.trousers !== null}`; });
    expect(new Set(seen).size).toBe(OUTFITS.length);
  });

  it("uses the bought models for their own clothes and hair", () => {
    for (const o of ["hoodie", "overalls", "suit", "dress"]) expect(look({ outfit: o }).top, o).toBe(o);
    expect(look({ hair: "afro" }).hair).toBe("hoodie");
    expect(look({ hair: "curly" }).hair).toBe("suit");
    expect(look({ hair: "pigtails" })).toMatchObject({ hair: "overalls", cut: "full" });
  });

  it("makes the tracksuit in one colour, and the sweater with long sleeves and a skirt of another colour", () => {
    const t = look({ outfit: "tracksuit", outfitColor: "green" });
    expect(t).toMatchObject({ top: "hoodie", stripes: true });
    expect(t.trousers).toBe(t.topColor);
    const s = look({ outfit: "sweater_skirt", outfitColor: "red" });
    expect(s).toMatchObject({ top: "dress", sleeves: "hoodie" });
    expect(s.skirtColor).not.toBe(s.topColor);
  });

  it("gives shirt and shorts bare legs, and leaves the trousers on with other clothes", () => {
    expect(look({ outfit: "shirt_shorts" })).toMatchObject({ top: "man", legs: "shorts" });
    for (const o of ["tshirt_jeans", "hoodie", "suit"]) expect(look({ outfit: o }).legs, o).toBe("trousers");
  });

  it("gives women and men their own head, on any saved look", () => {
    expect(look({ gender: "female", head: "w5" }).head).toBe("film");
    expect(look({ gender: "male", head: "m3" }).head).toBe("filmman");
    expect(look({ gender: "nonbinary", head: "m3" }).head).toBe("filmman");
    // saved before the new heads
    expect(look({ gender: "female", head: "w1" }).head).toBe("film");
    expect(look({ gender: "male", head: "m2" }).head).toBe("filmman");
    expect(look({ gender: "nonbinary", head: "w2" }).head).toBe("film");
    for (const skin of SKIN_TONES) expect(look({ skin: skin.id }).skin).toMatch(/^#/);
  });

  it("uses the detailed hair of the new heads for the bun and for short hair, on everybody", () => {
    for (const gender of ["female", "male"]) {
      expect(look({ gender, hair: "bun" })).toMatchObject({ hair: "film", cut: "full" });
      expect(look({ gender, hair: "short" })).toMatchObject({ hair: "filmman", cut: "full" });
    }
    expect(look({ hair: "bun", accessory: "cap" }).hair).toBe("none");
  });

  it("lists every model file a look needs, and no other", () => {
    expect(modelsFor(look({ gender: "male", head: "m3", hair: "short", outfit: "tshirt_jeans", facialHair: "none" })).sort()).toEqual(["filmman", "man"]);
    expect(modelsFor(look({ gender: "female", head: "w5", hair: "long", outfit: "suit" })).sort()).toEqual(["film", "man", "suit", "woman"]); // the suit is measured on the man
    expect(modelsFor(look({ gender: "male", head: "m3", hair: "afro", outfit: "shirt_shorts" }))).toEqual(expect.arrayContaining(["filmman", "man", "hoodie", "dress", "woman"]));
    expect(modelsFor(look({ gender: "male", head: "m3", hair: "bun", outfit: "tshirt_jeans" })).sort()).toEqual(["film", "filmman", "man", "woman"]);
  });

  it("tells a buzz cut from a bald head", () => {
    expect(look({ hair: "buzz" })).toMatchObject({ hair: "none", buzz: true });
    expect(look({ hair: "bald" })).toMatchObject({ hair: "none", buzz: false });
  });

  it("hides short hair and a bun under a hat, but not long hair", () => {
    expect(look({ hair: "short", accessory: "cap" })).toMatchObject({ hair: "none", buzz: true });
    expect(look({ hair: "bun", accessory: "beanie" }).hair).toBe("none");
    expect(look({ hair: "afro", accessory: "cap" })).toMatchObject({ hair: "none", buzz: true });
    expect(look({ hair: "long", accessory: "cap" }).hair).toBe("woman");
    expect(look({ hair: "bald", accessory: "cap" })).toMatchObject({ hair: "none", buzz: false });
  });

  it("makes a broad body wider than a slim one", () => {
    expect(look({ build: "slim" }).width).toBeLessThan(look({ build: "average" }).width);
    expect(look({ build: "broad" }).width).toBeGreaterThan(look({ build: "curvy" }).width);
  });

  it("passes the chosen colours on", () => {
    expect(look({ skin: "deep" }).skin).toBe(SKIN_TONES.find((s) => s.id === "deep")!.hex);
  });
});

describe("knees of a seated twin", () => {
  const thigh = 0.38, shin = 0.34, ankle = 0.127, hip = 0.25 / UNIT + 0.085;
  const sole = (pitch: number, knee: number) => hip - thigh * Math.cos(pitch) - shin * Math.cos(pitch - knee) - ankle;

  it("puts the sole on the floor when the leg is too long for the chair", () => {
    const k = kneeForFloor(1.5, 1.45, hip, thigh, shin, ankle);
    expect(k).toBeLessThan(1.45);
    expect(sole(1.5, k)).toBeCloseTo(0.02 / UNIT, 5);
  });

  it("leaves the leg alone when it already has room", () => {
    expect(kneeForFloor(1.5, 1.45, hip + 0.3, thigh, shin, ankle)).toBe(1.45);
  });
});
