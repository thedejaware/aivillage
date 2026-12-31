import { describe, it, expect } from "vitest";
import type { InvitationView } from "@aivillage/shared";
import { countdownText, decidedText, secondsLeft } from "../../lib/hud/invitation";

const DECIDE_AT = "2026-10-20T10:01:30.000Z";

function inv(decided: InvitationView["decided"] = null): InvitationView {
  return {
    id: "i1", kind: "invite", fromTwinIds: ["t1", "t2"], fromNames: ["Sena", "Ravi"],
    text: "Sena and Ravi are going to the cinema. Join?", zone: "cinema", action: "watch_movie",
    createdAt: "2026-10-20T10:00:00.000Z", decideAt: DECIDE_AT, decided
  };
}

describe("secondsLeft", () => {
  it("counts the seconds until the twin decides", () => {
    expect(secondsLeft(inv(), new Date(Date.parse(DECIDE_AT) - 72_000))).toBe(72);
  });
  it("rounds a part second up", () => {
    expect(secondsLeft(inv(), new Date(Date.parse(DECIDE_AT) - 71_400))).toBe(72);
  });
  it("is 0 at and after the deadline, never negative", () => {
    expect(secondsLeft(inv(), new Date(DECIDE_AT))).toBe(0);
    expect(secondsLeft(inv(), new Date(Date.parse(DECIDE_AT) + 5_000))).toBe(0);
  });
});

describe("countdownText", () => {
  it("shows minutes and two-digit seconds", () => {
    expect(countdownText(72)).toBe("Your twin decides in 1:12");
    expect(countdownText(9)).toBe("Your twin decides in 0:09");
    expect(countdownText(0)).toBe("Your twin decides in 0:00");
  });
});

describe("decidedText", () => {
  it("your yes / no / own words", () => {
    expect(decidedText(inv({ by: "you", answer: "yes", text: "" }))).toBe("You said yes");
    expect(decidedText(inv({ by: "you", answer: "no", text: "" }))).toBe("You said no");
    expect(decidedText(inv({ by: "you", answer: "words", text: "library first, then the cinema" }))).toBe(
      "You answered: library first, then the cinema"
    );
  });
  it("the twin's own decision is its line", () => {
    expect(decidedText(inv({ by: "twin", answer: "no", text: "Kai is too tired — maybe next time." }))).toBe(
      "Kai is too tired — maybe next time."
    );
  });
  it("is empty while undecided", () => {
    expect(decidedText(inv())).toBe("");
  });
});

describe("decidedText: what my answer actually did (found by the final review)", () => {
  const base = { id: "c", kind: "invite" as const, fromTwinIds: ["s"], fromNames: ["Sena"], text: "x", zone: null, action: null, createdAt: "", decideAt: "" };
  it("adds the server's result after my yes/no", () => {
    expect(decidedText({ ...base, decided: { by: "you", answer: "yes", text: "Sena left the village" } })).toBe("You said yes · Sena left the village");
    expect(decidedText({ ...base, decided: { by: "you", answer: "no", text: "❌ Sena went to the cinema without you" } })).toBe("You said no · ❌ Sena went to the cinema without you");
    expect(decidedText({ ...base, decided: { by: "you", answer: "yes", text: "Yes" } })).toBe("You said yes");
  });
});
