// --- "My twin is me": the twin IS the player in the village ---
// What the player tells it is its own life; what the player asks for is its own
// wish. Prompts never call the player its "owner".

/** The model talks ABOUT the player instead of to them: "The real Memo wants me to…", "Memo asks me to…". */
const narrates = (name: string): RegExp => {
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\breal ${n}\\b|^${n} (?:is asking|asks|asked|wants|wanted|says|said|tells|told)\\b`, "i");
};

/**
 * What the twin really says to the player, without narration about them. With
 * an order the whole narrated reply goes (its rest only describes the order).
 */
export function spokenReply(name: string, reply: string, hasOrder: boolean): string {
  const re = narrates(name);
  const sentences = reply.split(/(?<=[.!?…]["”']?)\s+/);
  const spoken = sentences.filter((s) => !re.test(s.trim()));
  if (spoken.length === sentences.length) return reply;
  return hasOrder ? "" : spoken.join(" ").trim();
}

/** The facts the player shared, as the twin's own life (older notes still say "Owner …"). */
export function ownLifeLines(facts: string[]): string[] {
  if (facts.length === 0) return [];
  return [`About your own life (a note that says "Owner" means you):`, ...facts.map((f) => `- ${f}`)];
}
