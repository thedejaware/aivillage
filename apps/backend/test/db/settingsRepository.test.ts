import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "drizzle-orm";
import { startTestDb, type TestDb } from "./helpers.js";
import { DrizzleSettingsRepository, maskKey } from "../../src/db/settingsRepository.js";

let tdb: TestDb;
let repo: DrizzleSettingsRepository;

beforeAll(async () => {
  tdb = await startTestDb();
  repo = new DrizzleSettingsRepository(tdb.db);
});
afterAll(async () => { await tdb.stop(); });

describe("DrizzleSettingsRepository", () => {
  it("is empty before the first setup", async () => {
    expect(await repo.get()).toBeNull();
  });
  it("saves and reads the village settings", async () => {
    const s = { provider: "gemini", model: "gemini-flash-lite", apiKey: "AIza-secret-1234", baseUrl: null, chattiness: "normal" as const };
    await repo.save(s);
    expect(await repo.get()).toEqual(s);
  });
  it("keeps a single row: saving again replaces it", async () => {
    await repo.save({ provider: "ollama", model: "llama3.2", apiKey: null, baseUrl: "http://localhost:11434/v1", chattiness: "busy" });
    expect(await repo.get()).toMatchObject({ provider: "ollama", apiKey: null, chattiness: "busy" });
  });
});

describe("calm by default (my twin first)", () => {
  it("an old village (saved before the switch) becomes calm once", async () => {
    await tdb.db.execute(sql`update village_settings set chattiness = 'normal', pace_version = 0`);
    expect(await repo.ensureCalmOnce()).toBe(true);
    expect((await repo.get())?.chattiness).toBe("calm");
    expect(await repo.ensureCalmOnce()).toBe(false); // only once
  });

  it("a choice saved after the switch stays", async () => {
    await repo.save({ provider: "gemini", model: "m", apiKey: null, baseUrl: null, chattiness: "busy" });
    expect(await repo.ensureCalmOnce()).toBe(false);
    expect((await repo.get())?.chattiness).toBe("busy");
  });

  it("an unknown stored value reads as calm", async () => {
    await tdb.db.execute(sql`update village_settings set chattiness = 'wild'`);
    expect((await repo.get())?.chattiness).toBe("calm");
  });
});

describe("maskKey", () => {
  it("shows only the last 4 characters", () => {
    expect(maskKey("sk-ant-abcdefgh1234")).toBe("••••1234");
    expect(maskKey(null)).toBeNull();
    expect(maskKey("abc")).toBe("••••");
  });
});
