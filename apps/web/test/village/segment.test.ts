import { describe, expect, it } from "vitest";
import { withoutCrumbs } from "../../components/village/avatar/real/segment";

describe("picking the hair of a model", () => {
  // triangles 0-4 hang together, 5-6 are a loose crumb (an earring), 7 is not hair
  const nb = [[1], [0, 2], [1, 3], [2, 4], [3, 7], [6], [5], [4]];
  const hair = (t: number) => t !== 7;

  it("leaves small loose pieces out and keeps the big ones", () => {
    const keep = withoutCrumbs(nb, hair, 3);
    expect(nb.map((_, t) => keep(t))).toEqual([true, true, true, true, true, false, false, false]);
  });

  it("keeps everything when nothing is smaller than the limit", () => {
    const keep = withoutCrumbs(nb, hair, 2);
    expect(nb.map((_, t) => keep(t))).toEqual([true, true, true, true, true, true, true, false]);
  });
});
