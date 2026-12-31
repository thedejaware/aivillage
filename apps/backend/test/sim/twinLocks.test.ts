import { describe, it, expect } from "vitest";
import { claimTwins, isClaimed, releaseTwins } from "../../src/sim/twinLocks.js";

describe("twinLocks: two holders don't free each other's twin (found by the final review)", () => {
  it("a twin stays held until every holder lets go", () => {
    claimTwins(["a"]); // the next-step loop plans for it
    claimTwins(["a"]); // a talk starts meanwhile
    releaseTwins(["a"]); // the loop is done
    expect(isClaimed("a")).toBe(true); // the talk still holds it
    releaseTwins(["a"]);
    expect(isClaimed("a")).toBe(false);
  });

  it("an extra release does no harm", () => {
    releaseTwins(["b"]);
    claimTwins(["b"]);
    expect(isClaimed("b")).toBe(true);
    releaseTwins(["b"]);
    expect(isClaimed("b")).toBe(false);
  });
});
