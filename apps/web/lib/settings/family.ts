import { FAMILY_KINDS, familyRoleOf, type FamilyLink, type FamilyRole } from "@aivillage/shared";

export interface Relative {
  id: string;
  name: string;
  /** what they are to this twin ("mother") */
  role: FamilyRole;
  /** what this twin is to them ("son") */
  back: FamilyRole;
}

/** A twin's relatives, read from its own side. */
export function relativesOf(links: FamilyLink[], twins: { id: string; name: string }[], id: string): Relative[] {
  return twins
    .flatMap((t) => {
      const role = familyRoleOf(links, t.id, id);
      const back = familyRoleOf(links, id, t.id);
      return role && back ? [{ id: t.id, name: t.name, role, back }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Every family word, grouped as in the select box. */
export const familyGroups = (): FamilyRole[][] => FAMILY_KINDS.map((k) => [...k.roles]);
