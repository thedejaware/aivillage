// --- Family links: facts the player sets. They never change by themselves; feelings (social.ts) change beside them. ---

/** Each kind of relative: its words (female, male, neutral), and the kind the other one is. */
export const FAMILY_KINDS = [
  { id: "parent", other: "child", roles: ["mother", "father", "parent"] },
  { id: "child", other: "parent", roles: ["daughter", "son", "child"] },
  { id: "sibling", other: "sibling", roles: ["sister", "brother", "sibling"] },
  { id: "partner", other: "partner", roles: ["wife", "husband", "partner"] },
  { id: "grandparent", other: "grandchild", roles: ["grandmother", "grandfather", "grandparent"] },
  { id: "grandchild", other: "grandparent", roles: ["granddaughter", "grandson", "grandchild"] },
  { id: "aunt_uncle", other: "niece_nephew", roles: ["aunt", "uncle", "aunt or uncle"] },
  { id: "niece_nephew", other: "aunt_uncle", roles: ["niece", "nephew", "niece or nephew"] },
  { id: "cousin", other: "cousin", roles: ["cousin"] },
  { id: "stepparent", other: "stepchild", roles: ["stepmother", "stepfather", "stepparent"] },
  { id: "stepchild", other: "stepparent", roles: ["stepdaughter", "stepson", "stepchild"] },
  { id: "parent_in_law", other: "child_in_law", roles: ["mother-in-law", "father-in-law", "parent-in-law"] },
  { id: "child_in_law", other: "parent_in_law", roles: ["daughter-in-law", "son-in-law", "child-in-law"] },
  { id: "sibling_in_law", other: "sibling_in_law", roles: ["sister-in-law", "brother-in-law", "sibling-in-law"] }
] as const;

export type FamilyRole = (typeof FAMILY_KINDS)[number]["roles"][number];

/** One link between two twins, stored once and read from both sides. */
export interface FamilyLink {
  aId: string;
  bId: string;
  /** what A is to B ("mother") */
  aRole: FamilyRole;
  /** what B is to A ("son") */
  bRole: FamilyRole;
}

const kindOf = (role: string) => FAMILY_KINDS.find((k) => (k.roles as readonly string[]).includes(role));

export function isFamilyRole(v: unknown): v is FamilyRole {
  return typeof v === "string" && kindOf(v) !== undefined;
}

/** What the other one can be: a mother has a daughter, a son or a child. */
export function backRoles(role: FamilyRole): FamilyRole[] {
  const other = kindOf(role)!.other;
  return [...FAMILY_KINDS.find((k) => k.id === other)!.roles];
}

export const rolesFit = (role: FamilyRole, back: FamilyRole): boolean => backRoles(role).includes(back);

/** The word that fits a twin's look (the player can choose another one). */
export function defaultRole(roles: FamilyRole[], gender: string | undefined): FamilyRole {
  const i = gender === "female" ? 0 : gender === "male" ? 1 : 2;
  return roles[i] ?? roles[roles.length - 1];
}

/** What `who` is to `to` ("mother"), or null when they aren't family. */
export function familyRoleOf(links: FamilyLink[], who: string, to: string): FamilyRole | null {
  for (const l of links) {
    if (l.aId === who && l.bId === to) return l.aRole;
    if (l.bId === who && l.aId === to) return l.bRole;
  }
  return null;
}

export type FamilyFeeling = "furious" | "upset" | "okay" | "warm" | "very close";

/** How someone feels about a relative right now (the same steps as labelFor, without calling family a friend). */
export function familyFeeling(score: number): FamilyFeeling {
  if (score <= -60) return "furious";
  if (score <= -25) return "upset";
  if (score < 25) return "okay";
  if (score < 60) return "warm";
  return "very close";
}
