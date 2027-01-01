import { familyFeeling, familyRoleOf, labelFor, type FamilyFeeling, type FamilyLink, type FamilyRole, type Twin } from "@aivillage/shared";

/**
 * Family in what the AI is told. A link is a fact the player set ("Nermin is
 * Deniz's mother"); the score beside it is only how they feel right now. So a
 * relative is never described with a friend-or-rival label.
 */
export interface Family {
  links: FamilyLink[];
  nameOf: Map<string, string>;
}

export const NO_FAMILY: Family = { links: [], nameOf: new Map() };

/** The links between these twins (a hidden relative isn't in the village). */
export function familyOf(links: FamilyLink[], twins: Pick<Twin, "id" | "name">[]): Family {
  const nameOf = new Map(twins.map((t) => [t.id, t.name] as const));
  return { links: links.filter((l) => nameOf.has(l.aId) && nameOf.has(l.bId)), nameOf };
}

/** What `who` is to `to`. */
export const roleIn = (family: Family, who: string, to: string): FamilyRole | null => familyRoleOf(family.links, who, to);

const sentence = (l: FamilyLink, f: Family): string => {
  const a = f.nameOf.get(l.aId)!;
  const b = f.nameOf.get(l.bId)!;
  return `${a} is ${b}'s ${l.aRole}, and ${b} is ${a}'s ${l.bRole}.`;
};

const TO_THEM: Record<FamilyFeeling, string> = {
  furious: "you are furious with them right now", upset: "you are upset with them right now", okay: "nothing special between you right now",
  warm: "you feel warm toward them", "very close": "you feel very close to them"
};
const FEELS: Record<FamilyFeeling, [string, string]> = {
  furious: ["is furious with", "is now furious with"], upset: ["is upset with", "is now upset with"], okay: ["feels okay about", "now feels okay about"],
  warm: ["feels warm toward", "now feels warm toward"], "very close": ["feels very close to", "now feels very close to"]
};

/** What someone is to this twin, after "your": "friend", or "mother; you feel warm toward them". Nothing when they barely know each other. */
export function feelingWords(family: Family, meId: string, otherId: string, score: number): string | undefined {
  const role = roleIn(family, otherId, meId);
  if (role) return `${role}; ${TO_THEM[familyFeeling(score)]}`;
  return score === 0 ? undefined : labelFor(score);
}

/** The same for a list ("- Nermin: your mother; …", "- Ravi: friend"). */
export const feelingLabel = (family: Family, meId: string, otherId: string, score: number): string =>
  roleIn(family, otherId, meId) ? `your ${feelingWords(family, meId, otherId, score)}` : labelFor(score);

const withArticle = (label: string) => `${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`;

/** How two twins stand to each other: the link first, the feelings beside it. */
export function relationLines(prefix: string, a: Twin, b: Twin, scoreAtoB: number, scoreBtoA: number, family: Family = NO_FAMILY): string[] {
  const link = family.links.find((l) => (l.aId === a.id && l.bId === b.id) || (l.aId === b.id && l.bId === a.id));
  if (!link) {
    return [`${prefix}: ${a.name} sees ${b.name} as ${withArticle(labelFor(scoreAtoB))} (score ${scoreAtoB}). ${b.name} sees ${a.name} as ${withArticle(labelFor(scoreBtoA))} (score ${scoreBtoA}).`];
  }
  const feels = (x: Twin, y: Twin, score: number) => `${x.name} ${FEELS[familyFeeling(score)][0]} ${y.name} (score ${score})`;
  return [
    `They are family: ${sentence(link, family)} That is a fact and never changes, even if an older note says something else. They talk as people in such a family do, and never call each other a friend, a neighbour or an acquaintance.`,
    `Feelings right now: ${feels(a, b, scoreAtoB)}. ${feels(b, a, scoreBtoA)}.`
  ];
}

/** The other family links of the people in a talk, so "our mother" is the right one. */
export function otherFamilyLines(people: Twin[], family: Family = NO_FAMILY, told?: [Twin, Twin]): string[] {
  const ids = new Set(people.map((p) => p.id));
  const others = family.links.filter((l) =>
    (ids.has(l.aId) || ids.has(l.bId)) && !(told && told.some((t) => t.id === l.aId) && told.some((t) => t.id === l.bId)));
  return others.length > 0 ? [`Other family in the village (facts): ${others.map((l) => sentence(l, family)).join(" ")}`] : [];
}

/** "Deniz now sees Ravi as a friend." / "Deniz now feels warm toward Nermin, Deniz's mother." */
export function feelingChanged(from: Twin, to: Twin, score: number, family: Family = NO_FAMILY): string {
  const role = roleIn(family, to.id, from.id);
  return role
    ? `${from.name} ${FEELS[familyFeeling(score)][1]} ${to.name}, ${from.name}'s ${role}.`
    : `${from.name} now sees ${to.name} as a ${labelFor(score)}.`;
}
