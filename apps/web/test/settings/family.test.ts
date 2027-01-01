import { describe, it, expect } from "vitest";
import type { FamilyLink } from "@aivillage/shared";
import { familyGroups, relativesOf } from "../../lib/settings/family";

const twins = [{ id: "n", name: "Nermin" }, { id: "d", name: "Deniz" }, { id: "e", name: "Emre" }];
const links: FamilyLink[] = [{ aId: "n", bId: "d", aRole: "mother", bRole: "son" }, { aId: "d", bId: "e", aRole: "brother", bRole: "brother" }];

describe("a twin's family in Settings", () => {
  it("lists relatives with what they are to this twin, from either side", () => {
    expect(relativesOf(links, twins, "d")).toEqual([
      { id: "e", name: "Emre", role: "brother", back: "brother" }, { id: "n", name: "Nermin", role: "mother", back: "son" }
    ]);
    expect(relativesOf(links, twins, "n")).toEqual([{ id: "d", name: "Deniz", role: "son", back: "mother" }]);
  });
  it("offers every word once", () => {
    const words = familyGroups().flat();
    expect(new Set(words).size).toBe(words.length);
    expect(words).toContain("grandmother");
  });
});
