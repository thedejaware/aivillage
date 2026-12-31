import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestDb, type TestDb } from "../db/helpers.js";
import { whisperToTwin } from "../../src/chat/whisper.js";
import { TalkRegistry } from "../../src/sim/talkRegistry.js";
import { DrizzleChatRepository } from "../../src/db/chatRepository.js";

let tdb: TestDb;
let userId: string;
let memoId: string;
let senaId: string;

beforeAll(async () => {
  tdb = await startTestDb();
  // @ts-expect-error drizzle exposes raw client via session.client
  const client = tdb.db.session.client as { unsafe: (q: string) => Promise<{ id: string }[]> };
  const [u] = await client.unsafe(`insert into users (email) values ('me@x.com') returning id`);
  userId = u.id;
  const [m] = await client.unsafe(`insert into twins (name, owner_user_id, is_npc, role, location_zone) values ('Memo', '${userId}', false, 'main', 'plaza') returning id`);
  const [s] = await client.unsafe(`insert into twins (name, is_npc, location_zone) values ('Sena', true, 'plaza') returning id`);
  memoId = m.id;
  senaId = s.id;
});
afterAll(async () => { await tdb.stop(); });

describe("whisperToTwin: the chat box during a live persuasion", () => {
  it("not in a talk → null (a normal chat)", async () => {
    const registry = new TalkRegistry();
    expect(await whisperToTwin(userId, "tell her Ravi is coming too", registry, tdb.db)).toBeNull();
  });

  it("a hint goes to the twin's next line; no AI call, a short reply, both kept in the chat", async () => {
    const registry = new TalkRegistry();
    const c = registry.open([memoId, senaId], memoId, senaId, false)!;
    const out = await whisperToTwin(userId, "tell her Ravi is coming too", registry, tdb.db);
    expect(out).toMatchObject({ reply: "🤫 Got it.", command: null, worldChanged: false, twinId: memoId });
    expect(c.whispers).toEqual(["tell her Ravi is coming too"]);
    const chat = await new DrizzleChatRepository(tdb.db).recent(memoId, 2);
    expect(chat.map((m) => m.content)).toEqual(expect.arrayContaining(["tell her Ravi is coming too", "🤫 Got it."]));
    registry.close(c.id);
  });

  it("the talk was stopped but isn't cleaned up yet → a normal chat, the words are not lost", async () => {
    const registry = new TalkRegistry();
    const c = registry.open([memoId, senaId], memoId, senaId, false)!;
    registry.stop(c.id);
    expect(await whisperToTwin(userId, "how did it go?", registry, tdb.db)).toBeNull();
    expect(c.whispers).toEqual([]);
    registry.close(c.id);
  });

  it("a hint about someone else convincing someone is not an order", async () => {
    const registry = new TalkRegistry();
    const c = registry.open([memoId, senaId], memoId, senaId, false)!;
    expect(await whisperToTwin(userId, "did anyone persuade Sena to swim before?", registry, tdb.db)).not.toBeNull();
    expect(c.stopped).toBe(false);
    registry.close(c.id);
  });

  it("a real order ends the talk and goes on as a normal chat", async () => {
    const registry = new TalkRegistry();
    const c = registry.open([memoId, senaId], memoId, senaId, false)!;
    expect(await whisperToTwin(userId, "go to the gym", registry, tdb.db)).toBeNull();
    expect(c.stopped).toBe(true);
    expect(c.whispers).toEqual([]);
    registry.close(c.id);
  });
});
