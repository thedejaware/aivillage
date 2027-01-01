import { describe, it, expect } from "vitest";
import { FAMILY_KINDS, backRoles, defaultRole, familyFeeling, familyRoleOf, isFamilyRole, rolesFit, type FamilyLink } from "../src/index";

const links: FamilyLink[] = [
  { aId: "nermin", bId: "deniz", aRole: "mother", bRole: "son" },
  { aId: "deniz", bId: "emre", aRole: "brother", bRole: "brother" }
];

describe("family links", () => {
  it("one link reads right from both sides", () => {
    expect(familyRoleOf(links, "nermin", "deniz")).toBe("mother");
    expect(familyRoleOf(links, "deniz", "nermin")).toBe("son");
    expect(familyRoleOf(links, "emre", "deniz")).toBe("brother");
  });
  it("is nothing for twins that aren't linked", () => {
    expect(familyRoleOf(links, "nermin", "emre")).toBeNull();
  });
  it("offers only the words that fit the other side", () => {
    expect(backRoles("mother")).toEqual(["daughter", "son", "child"]);
    expect(backRoles("son")).toEqual(["mother", "father", "parent"]);
    expect(backRoles("brother")).toEqual(["sister", "brother", "sibling"]);
    expect(backRoles("husband")).toEqual(["wife", "husband", "partner"]);
  });
  it("every kind leads back to itself", () => {
    for (const k of FAMILY_KINDS) for (const r of k.roles) for (const back of backRoles(r)) {
      expect(rolesFit(r, back)).toBe(true);
      expect(backRoles(back)).toContain(r);
    }
    expect(rolesFit("mother", "mother")).toBe(false);
  });
  it("picks the word that fits the twin's look", () => {
    expect(defaultRole(backRoles("mother"), "male")).toBe("son");
    expect(defaultRole(backRoles("mother"), "female")).toBe("daughter");
    expect(defaultRole(backRoles("mother"), "nonbinary")).toBe("child");
    expect(defaultRole(backRoles("cousin"), "male")).toBe("cousin");
  });
  it("knows its own words only", () => {
    expect(isFamilyRole("sister")).toBe(true);
    expect(isFamilyRole("friend")).toBe(false);
    expect(isFamilyRole(null)).toBe(false);
  });
  it("feelings have their own words beside the link: never friend or acquaintance", () => {
    const words = [-80, -30, 0, 30, 80].map(familyFeeling);
    expect(words).toEqual(["furious", "upset", "okay", "warm", "very close"]);
  });
});
