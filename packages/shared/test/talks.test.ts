import { describe, it, expect } from "vitest";
import { captionMs, invitationText, isMainTwin, orderStatus, outcomeLine } from "../src/index.js";

describe("invitationText", () => {
  it("names who is going and where, then asks", () => {
    expect(invitationText(["Sena"], "the cinema")).toBe("Sena is going to the cinema. Join?");
    expect(invitationText(["Sena", "Ravi"], "the cinema")).toBe("Sena and Ravi are going to the cinema. Join?");
    expect(invitationText(["Sena", "Ravi", "Omar"], "the cinema")).toBe("Sena, Ravi and Omar are going to the cinema. Join?");
  });
});

describe("outcomeLine", () => {
  it("one line per outcome for the Talks tab", () => {
    expect(outcomeLine("Sena", "yes", null)).toBe("✅ Sena said yes");
    expect(outcomeLine("Sena", "no", null)).toBe("❌ Sena said no");
    expect(outcomeLine("Sena", "condition", "after I finish my pasta")).toBe("⏳ Sena: yes, after I finish my pasta");
    expect(outcomeLine("Sena", "later", null)).toBe("🤔 Sena: maybe later");
  });
});

describe("isMainTwin", () => {
  it("only the player's main twin", () => {
    expect(isMainTwin({ role: "main", ownerUserId: "u1" })).toBe(true);
    expect(isMainTwin({ role: "villager", ownerUserId: "u1" })).toBe(false);
    expect(isMainTwin({ role: "main", ownerUserId: null })).toBe(false);
    expect(isMainTwin({ ownerUserId: "u1" })).toBe(false);
  });
});

describe("captionMs (shared: the server paces persuasions with it)", () => {
  it("≈ 12 characters a second plus 1.5 s, between 3 s and 15 s", () => {
    expect(captionMs("x".repeat(60))).toBe(1500 + 60 * 83);
    expect(captionMs("Hi")).toBe(3000);
  });
});

describe("orderStatus for a persuasion", () => {
  it("a talk_to order with a goal reads as convincing", () => {
    const o = { kind: "talk_to" as const, zone: "cinema", targetName: "Sena", label: "Going to convince Sena", goal: "go to the cinema" };
    expect(orderStatus(o, true)).toBe("🗣️ Convincing Sena");
    expect(orderStatus(o, false)).toBe("🚶 Going to convince Sena");
  });
});
