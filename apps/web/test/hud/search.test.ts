import { describe, it, expect } from "vitest";
import { moveActive, noResults, searchVillagers } from "../../lib/hud/search";

const items = ["Aiko", "Ravi", "Sena", "Pablo Ruiz", "Tomas", "Daniel", "Mia"].map((name) => ({ id: name, name }));
const names = (q: string) => searchVillagers(items, q).map((i) => i.name);

describe("searchVillagers", () => {
  it("finds by any part of the name, big or small letters", () => {
    expect(names("RUI")).toEqual(["Pablo Ruiz"]);
    expect(names("  sena ")).toEqual(["Sena"]);
  });
  it("shows the first six when nothing is typed", () => {
    expect(names("")).toHaveLength(6);
  });
});

describe("noResults", () => {
  it("only when something is typed and nobody matches", () => {
    expect(noResults("zzz", 0)).toBe('No villager matches "zzz"');
    expect(noResults("  ", 0)).toBeNull();
    expect(noResults("sena", 1)).toBeNull();
  });
});

describe("moveActive: arrow keys in the list", () => {
  it("down and up go one row, and wrap around", () => {
    expect(moveActive("ArrowDown", 0, 3)).toBe(1);
    expect(moveActive("ArrowDown", 2, 3)).toBe(0);
    expect(moveActive("ArrowUp", 0, 3)).toBe(2);
    expect(moveActive("ArrowUp", 2, 3)).toBe(1);
  });
  it("other keys and an empty list do nothing", () => {
    expect(moveActive("a", 0, 3)).toBeNull();
    expect(moveActive("ArrowDown", 0, 0)).toBeNull();
  });
  it("a list that got shorter starts from its last row", () => {
    expect(moveActive("ArrowUp", 5, 2)).toBe(0);
  });
});
