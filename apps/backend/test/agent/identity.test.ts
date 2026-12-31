import { describe, it, expect } from "vitest";
import { ownLifeLines } from "../../src/agent/identity.js";

describe("ownLifeLines", () => {
  it("nothing to say → no lines", () => {
    expect(ownLifeLines([])).toEqual([]);
  });

  it("the player's facts are the twin's own life; old 'Owner …' notes mean the twin", () => {
    expect(ownLifeLines(["Owner has a dog", "I love jazz"])).toEqual([
      `About your own life (a note that says "Owner" means you):`,
      "- Owner has a dog",
      "- I love jazz"
    ]);
  });
});
