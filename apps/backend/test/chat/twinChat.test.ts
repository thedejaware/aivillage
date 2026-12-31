import { describe, it, expect } from "vitest";
import { parseChatReply, buildChatPrompt, buildChatToolPrompt, normalizeZone, buildChatTools, parseToolTurn, spokenReply, type ChatContext } from "../../src/chat/twinChat.js";
import type { Twin } from "@aivillage/shared";

const twin: Twin = {
  id: "t-1",
  ownerUserId: "u-1",
  name: "Memo",
  traits: ["charming gossip"],
  goals: ["become the most loved"],
  avatarSpriteUrl: null,
  skills: { building: 0, coding: 0, art: 0, social: 0 },
  reputation: 0,
  locationZone: "plaza",
  energy: 5,
  energyUpdatedAt: new Date().toISOString(),
  isNpc: false
};

describe("parseChatReply", () => {
  it("parses a well-formed reply with facts and goal", () => {
    const out = parseChatReply(
      '{"reply":"I missed you! Guess what Ravi said…","facts":["Owner has a job interview on Friday"],"goal":"make friends with Daniel"}'
    );
    expect(out.reply).toContain("missed you");
    expect(out.facts).toEqual(["Owner has a job interview on Friday"]);
    expect(out.goal).toBe("make friends with Daniel");
  });

  it("parses JSON wrapped in a markdown fence", () => {
    const out = parseChatReply('```json\n{"reply":"hey!","facts":[],"goal":null}\n```');
    expect(out.reply).toBe("hey!");
    expect(out.facts).toEqual([]);
    expect(out.goal).toBeNull();
  });

  it("falls back to raw text when the model ignores the JSON contract", () => {
    const out = parseChatReply("Just plain prose, no JSON at all.");
    expect(out.reply).toBe("Just plain prose, no JSON at all.");
    expect(out.facts).toEqual([]);
    expect(out.goal).toBeNull();
  });

  it("returns an empty reply for valid JSON that is not a chat reply (canned beat output)", () => {
    expect(parseChatReply('{"verb":"work","target":null}').reply).toBe("");
  });

  it("parses talk_to / stay / free actions", () => {
    expect(parseChatReply('{"reply":"ok","action":{"type":"talk_to","name":"Ravi"}}').command).toEqual({ type: "talk_to", targetName: "Ravi" });
    expect(parseChatReply('{"reply":"ok","action":{"type":"stay"}}').command).toEqual({ type: "stay" });
    expect(parseChatReply('{"reply":"ok","action":{"type":"free"}}').command).toEqual({ type: "free" });
  });

  it("falls back to raw text on malformed JSON", () => {
    const out = parseChatReply('{"reply": "unterminated');
    expect(out.reply).toContain("unterminated");
    expect(out.facts).toEqual([]);
  });

  it("caps facts at 3 and drops non-string entries", () => {
    const out = parseChatReply(
      '{"reply":"ok","facts":["a","b","c","d",42],"goal":""}'
    );
    expect(out.facts).toEqual(["a", "b", "c"]);
    expect(out.goal).toBeNull(); // empty string is not a goal
  });
});

describe("buildChatPrompt", () => {
  it("includes persona, owner facts, village life and the new message", () => {
    const prompt = buildChatPrompt(
      twin,
      {
        history: [
          { id: "m1", twinId: "t-1", role: "owner", content: "hi", createdAt: "" },
          { id: "m2", twinId: "t-1", role: "twin", content: "hello!", createdAt: "" }
        ],
        villageMemories: [
          { id: "mm", twinId: "t-1", kind: "chat", content: "Memo and Ravi talked at the café", importance: 1, createdAt: "" }
        ],
        ownerFacts: ["Owner loves sci-fi movies"],
        villagers: [{ name: "Ravi", zone: "event_space", feeling: "friend" }],
        myZone: "plaza"
      },
      "I got the job!"
    );
    expect(prompt).toContain("Memo");
    expect(prompt).toContain("charming gossip");
    expect(prompt).toContain("Owner loves sci-fi movies");
    expect(prompt).toContain("Memo and Ravi talked at the café");
    expect(prompt).toContain("I got the job!");
    expect(prompt).toContain("strict JSON");
    // full map awareness
    expect(prompt).toContain("VILLAGE MAP");
    expect(prompt).toContain("event_space");
    expect(prompt).toContain("THE LAWN");
    expect(prompt).toContain("Ravi is at THE LAWN");
    expect(prompt).toContain("your friend");
    expect(prompt).toContain("THE STAGE"); // where the twin currently is
    expect(prompt).toContain('"action"');
  });
});

describe("normalizeZone", () => {
  it("accepts canonical zone ids", () => {
    expect(normalizeZone("event_space")).toBe("event_space");
  });
  it("accepts display names", () => {
    expect(normalizeZone("THE LAWN")).toBe("event_space");
    expect(normalizeZone("the café")).toBe("maker_space");
  });
  it("accepts loose chat language", () => {
    expect(normalizeZone("lawn")).toBe("event_space");
    expect(normalizeZone("go to the cafe pls")).toBe("maker_space");
    expect(normalizeZone("quiet corner")).toBe("network_hub");
    expect(normalizeZone("stage")).toBe("plaza");
  });
  it("rejects unknown places", () => {
    expect(normalizeZone("the moon")).toBeNull();
  });
});

describe("parseChatReply actions", () => {
  it("parses a move action and normalizes the zone", () => {
    const out = parseChatReply('{"reply":"On my way to the Lawn!","facts":[],"goal":null,"action":{"type":"move","zone":"THE LAWN"}}');
    expect(out.command).toEqual({ type: "go", zone: "event_space" });
  });
  it("drops actions with unknown zones", () => {
    const out = parseChatReply('{"reply":"ok","facts":[],"goal":null,"action":{"type":"move","zone":"narnia"}}');
    expect(out.command).toBeNull();
  });
  it("defaults action to null when missing", () => {
    const out = parseChatReply('{"reply":"hey!","facts":[],"goal":null}');
    expect(out.command).toBeNull();
  });
});

describe("buildChatTools", () => {
  const tools = buildChatTools(["Ravi", "Aiko"]);
  const byName = new Map(tools.map((t) => [t.name, t]));

  it("offers every action the twin can take", () => {
    expect([...byName.keys()].sort()).toEqual(["be_free", "do_action", "go_to", "invite_along", "just_talk", "persuade", "remember_fact", "set_goal", "stay_here", "talk_to"]);
  });
  it("go_to only accepts real venues", () => {
    const place = (byName.get("go_to")!.input_schema as unknown as { properties: { place: { enum: string[] } } }).properties.place;
    expect(place.enum.sort()).toEqual(["bike_rack", "cinema", "event_space", "funfair", "garden", "gym", "home", "kitchen", "library", "maker_space", "network_hub", "plaza", "pool"]);
  });
  it("talk_to only accepts real villagers", () => {
    const name = (byName.get("talk_to")!.input_schema as unknown as { properties: { name: { enum: string[] } } }).properties.name;
    expect(name.enum).toEqual(["Ravi", "Aiko"]);
  });
});

describe("parseToolTurn", () => {
  const villagers = ["Ravi", "Aiko"];

  it("persuade: walk over and try to convince them (a real villager and a goal, else nothing)", () => {
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "persuade", input: { name: "aiko", goal: "go to the cinema" } }] }, villagers).command)
      .toEqual({ type: "persuade", targetName: "Aiko", goal: "go to the cinema" });
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "persuade", input: { name: "Nobody", goal: "x" } }] }, villagers).command).toBeNull();
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "persuade", input: { name: "Aiko" } }] }, villagers).command)
      .toEqual({ type: "talk_to", targetName: "Aiko" });
  });

  it("reads the spoken reply, the command and remembered facts", () => {
    const out = parseToolTurn(
      {
        text: "On my way!",
        toolCalls: [
          { name: "go_to", input: { place: "maker_space" } },
          { name: "remember_fact", input: { fact: "Owner loves tea" } }
        ]
      },
      villagers
    );
    expect(out).toEqual({ reply: "On my way!", facts: ["Owner loves tea"], goal: null, command: { type: "go", zone: "maker_space" } });
  });

  it("maps talk_to, stay_here, be_free and set_goal", () => {
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "talk_to", input: { name: "aiko" } }] }, villagers).command)
      .toEqual({ type: "talk_to", targetName: "Aiko" });
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "stay_here", input: {} }] }, villagers).command).toEqual({ type: "stay" });
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "be_free", input: {} }] }, villagers).command).toEqual({ type: "free" });
    expect(parseToolTurn({ text: "ok", toolCalls: [{ name: "set_goal", input: { goal: "befriend Ravi" } }] }, villagers).goal).toBe("befriend Ravi");
  });

  it("drops commands that point at unknown places or people", () => {
    expect(parseToolTurn({ text: "hm", toolCalls: [{ name: "go_to", input: { place: "narnia" } }] }, villagers).command).toBeNull();
    expect(parseToolTurn({ text: "hm", toolCalls: [{ name: "talk_to", input: { name: "Gandalf" } }] }, villagers).command).toBeNull();
  });

  it("caps facts at 3", () => {
    const calls = ["a", "b", "c", "d"].map((f) => ({ name: "remember_fact", input: { fact: f } }));
    expect(parseToolTurn({ text: "ok", toolCalls: calls }, villagers).facts).toEqual(["a", "b", "c"]);
  });
});

describe("do_action / talk_to message", () => {
  const villagers = ["Ravi", "Aiko"];
  it("do_action lists the catalogue and accepts free actions", () => {
    const tool = buildChatTools(villagers).find((t) => t.name === "do_action")!;
    expect(tool.description).toContain("wash_hands");
    expect(tool.description).toContain("hug");
    expect(tool.input_schema.required).toEqual(["language", "say", "action"]);
  });
  it("do_action lists the Main Street activities and says a partner can be invited", () => {
    const tool = buildChatTools(villagers).find((t) => t.name === "do_action")!;
    for (const id of ["swim", "sunbathe", "work_out", "run", "ride_bike", "watch_movie", "ride_coaster", "garden", "drink_juice", "sleep"]) {
      expect(tool.description).toContain(id);
    }
    expect(tool.description).toMatch(/take Sena to the cinema|invite/i);
    const target = (tool.input_schema as unknown as { properties: { target: { description: string } } }).properties.target;
    expect(target.description).toMatch(/invite|place/i);
  });
  it("maps do_action into an act command", () => {
    const out = parseToolTurn({ text: "Coming!", toolCalls: [{ name: "do_action", input: { action: "hug", target: "ravi" } }] }, villagers);
    expect(out.command).toEqual({ type: "act", action: "hug", target: "Ravi" });
  });
  it("keeps a mime's own label and emoji", () => {
    const out = parseToolTurn({ text: "", toolCalls: [{ name: "do_action", input: { action: "play guitar", emoji: "🎸" } }] }, villagers);
    expect(out.command).toEqual({ type: "act", action: "play guitar", target: null, emoji: "🎸" });
  });
  it("do_action can cook a named dish", () => {
    const tool = buildChatTools(villagers).find((t) => t.name === "do_action")!;
    for (const id of ["cook", "read_library", "study"]) expect(tool.description).toContain(id);
    const dish = (tool.input_schema as unknown as { properties: { dish: { description: string } } }).properties.dish;
    expect(dish.description).toMatch(/cook/i);
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "do_action", input: { action: "cook", dish: "Pasta", target: "Aiko" } }] }, villagers).command)
      .toEqual({ type: "act", action: "cook", target: "Aiko", dish: { name: "pasta", look: "pasta" } });
    // the model wrote the dish into the action text
    expect(parseToolTurn({ text: "", toolCalls: [{ name: "do_action", input: { action: "cook sushi" } }] }, villagers).command)
      .toEqual({ type: "act", action: "cook", target: null, dish: { name: "sushi", look: "plate" } });
  });
  it("talk_to can carry a message to pass on", () => {
    const out = parseToolTurn({ text: "", toolCalls: [{ name: "talk_to", input: { name: "Aiko", message: "dinner is ready" } }] }, villagers);
    expect(out.command).toEqual({ type: "talk_to", targetName: "Aiko", message: "dinner is ready" });
  });
});

describe("chat prompts: my twin is me", () => {
  const BANNED = /your owner|owner asked|owner wants|owner must|owner is in charge/i;
  const ctx: ChatContext = {
    history: [
      { id: "m1", twinId: "t-1", role: "owner", content: "hi", createdAt: "" },
      { id: "m2", twinId: "t-1", role: "twin", content: "hello!", createdAt: "" }
    ],
    villageMemories: [],
    ownerFacts: ["Owner has a dog"],
    villagers: [{ name: "Sena", zone: "plaza" }],
    myZone: "plaza"
  };

  for (const [label, build] of [["buildChatPrompt", buildChatPrompt], ["buildChatToolPrompt", buildChatToolPrompt]] as const) {
    it(`${label}: the player is Memo too, their wishes are the twin's own`, () => {
      const p = build(twin, ctx, "tell Sena dinner is ready");
      expect(p).not.toMatch(BANNED);
      expect(p).toMatch(/Their wishes are your wishes/);
      expect(p).toContain("The person writing to you is Memo too");
      expect(p).toContain("Them: hi");
      expect(p).toContain("You: hello!");
      expect(p).toContain("About your own life");
      expect(p).toContain("- Owner has a dog");
      expect(p).toContain(`They just said: "tell Sena dinner is ready"`);
    });

    it(`${label}: talks TO the player, and never puts "the real Memo" in the twin's mouth`, () => {
      const old = "The real Memo is asking me to convince Sena. I'll walk over and persuade her.";
      const history = [...ctx.history, { id: "m3", twinId: "t-1", role: "twin" as const, content: old, createdAt: "" }];
      const p = build({ ...twin, traits: [], goals: [] }, { ...ctx, history }, "convince Sena to go to the cinema");
      expect(p).toMatch(/Talk to them directly, as "you"/);
      expect(p).not.toMatch(/real Memo/i); // the model repeats what it reads, its own old replies too
      expect(p).toContain("You: On it!"); // …but the old order must not look unanswered
    });

    it(`${label}: answers in the language of the newest message, not of the chat before`, () => {
      const p = build(twin, ctx, "where is Sena?");
      expect(p).toMatch(/Answer in the language of this newest message/);
      expect(p.indexOf("Answer in the language")).toBeGreaterThan(p.indexOf(`They just said: "where is Sena?"`));
    });

    it(`${label}: a question is answered in words, and the twin knows what it is doing`, () => {
      expect(build(twin, ctx, "what are you doing?")).toMatch(/A question or small talk gets an answer in words only/);
      expect(build(twin, ctx, "what are you doing?")).toContain("Right now you are: nothing special.");
      const order = {
        kind: "act" as const, zone: "plaza", targetName: null, label: "sing",
        issuedAt: new Date().toISOString(), holdUntil: new Date(Date.now() + 60_000).toISOString()
      };
      expect(build({ ...twin, order }, ctx, "what are you doing?")).toContain("Right now you are: sing.");
    });
  }

  it("the tool prompt still asks for the tool call in the same turn", () => {
    expect(buildChatToolPrompt(twin, ctx, "go to the gym")).toMatch(/call the matching tool in this same turn/);
  });

  it("both prompts: the twin knows its real plan, and may not make one up", () => {
    for (const build of [buildChatPrompt, buildChatToolPrompt]) {
      expect(build(twin, { ...ctx, plans: ["swim at THE POOL", "read at THE LIBRARY"] }, "what next?"))
        .toContain("What you will do next: swim at THE POOL, then read at THE LIBRARY.");
      const none = build(twin, ctx, "what next?");
      expect(none).toContain("What you will do next: not decided yet.");
      expect(none).toMatch(/never claim another place, activity or plan/i);
    }
  });

  it("the JSON prompt asks for first-person facts", () => {
    expect(buildChatPrompt(twin, ctx, "I have a cat")).toMatch(/first-person/);
  });

  it("tools: facts are first-person, a message is the twin's own words, no owner anywhere", () => {
    const tools = buildChatTools(["Sena"]);
    const fact = tools.find((t) => t.name === "remember_fact")!;
    expect(fact.description).toMatch(/first-person/);
    const msg = (tools.find((t) => t.name === "talk_to")!.input_schema as unknown as { properties: { message: { description: string } } }).properties.message;
    expect(msg.description).toBe("optional: what you want to tell them, as your own words");
    expect(JSON.stringify(tools)).not.toMatch(/owner/i);
  });
});

describe("tools carry what the twin says aloud", () => {
  it("every tool has a required 'say', and just_talk is there for words only", () => {
    for (const t of buildChatTools(["Sena"])) {
      expect(t.input_schema.properties).toHaveProperty("say");
      expect(t.input_schema.required).toContain("say");
    }
  });
  it("names the language of the newest message before it speaks (a rule alone lost to the chat before)", () => {
    for (const t of buildChatTools(["Sena"])) {
      expect(Object.keys(t.input_schema.properties).slice(0, 2)).toEqual(["language", "say"]);
      expect(t.input_schema.required?.slice(0, 2)).toEqual(["language", "say"]);
      expect((t.input_schema.properties.language as { description: string }).description).toMatch(/not of the chat before.*names/);
    }
    const empty = { history: [], villageMemories: [], ownerFacts: [], villagers: [], myZone: "plaza" };
    // it named English and still wrote Turkish until this was the very last line
    expect(buildChatToolPrompt(twin, empty, "ok stop").split("\n").pop()).toMatch(/^The message to answer now: "ok stop"\. First name its language/);
    const p = buildChatPrompt(twin, empty, "hi");
    expect(p).toContain(`{"language":"...","reply":"..."`);
    expect(parseChatReply('{"language":"English","reply":"Hi!","facts":[]}').reply).toBe("Hi!");
  });
  it("shows the 'say' of the call, never the thinking around it", () => {
    const talk = { name: "just_talk", input: { say: "I'm at the stage!" } };
    expect(parseToolTurn({ text: "They ask where I am, so I'll answer.", toolCalls: [talk] }, [])).toMatchObject({ reply: "I'm at the stage!", command: null });
    const go = { name: "go_to", input: { say: "Off to the lawn!", place: "event_space" } };
    expect(parseToolTurn({ text: "", toolCalls: [go] }, [])).toMatchObject({ reply: "Off to the lawn!", command: { type: "go", zone: "event_space" } });
  });
  it("two calls in one turn: one reply, not two", () => {
    const out = parseToolTurn({ text: "", toolCalls: [
      { name: "remember_fact", input: { say: "Noted!", fact: "I have a dog" } },
      { name: "just_talk", input: { say: "A dog! What's its name?" } }
    ] }, []);
    expect(out).toMatchObject({ reply: "A dog! What's its name?", facts: ["I have a dog"] });
  });
  it("the prompt asks for a tool every time, and marks the old messages as done", () => {
    const p = buildChatToolPrompt(twin, { history: [], villageMemories: [], ownerFacts: [], villagers: [], myZone: "plaza" }, "hi");
    expect(p).toMatch(/Always answer by calling a tool/);
    expect(p).toMatch(/already done: never act on it again/);
  });
});

describe("spokenReply: only what the twin says to the player", () => {
  it("keeps a normal reply as it is", () => {
    expect(spokenReply("Memo", "Sure, I'm on my way! Real friends don't wait.", true)).toBe("Sure, I'm on my way! Real friends don't wait.");
    expect(spokenReply("Memo", "Memo and Sena, best friends forever!", false)).toBe("Memo and Sena, best friends forever!");
  });
  it("a narrated order is not a reply: empty, so the short acknowledgement is used", () => {
    expect(spokenReply("Memo", "The real Memo wants me to convince Ravi to drink coffee with them. I'll go persuade Ravi.", true)).toBe("");
    expect(spokenReply("Memo", "Memo asks me to run on the road. I'll do the run action.", true)).toBe("");
  });
  it("without an order only the narrating sentences go", () => {
    expect(spokenReply("Memo", "The real Memo is asking about my day. I had a great swim!", false)).toBe("I had a great swim!");
  });
});

describe("two orders in one message", () => {
  const v = ["Ravi", "Aiko"];
  const turn = (...toolCalls: { name: string; input: Record<string, unknown> }[]) => parseToolTurn({ text: "", toolCalls }, v);

  it("both are kept, in order", () => {
    expect(turn({ name: "go_to", input: { place: "library" } }, { name: "talk_to", input: { name: "Ravi" } }))
      .toMatchObject({ command: { type: "go", zone: "library" }, next: [{ type: "talk_to", targetName: "Ravi" }] });
  });
  it("the prompt asks for a call for each thing, in order", () => {
    const p = buildChatToolPrompt(twin, { history: [], villageMemories: [], ownerFacts: [], villagers: [], myZone: "plaza" }, "hi");
    expect(p).toMatch(/several things one after another.*one tool for each.*in that order/i);
  });
  it("walking there is part of doing it there: one order", () => {
    const out = turn({ name: "go_to", input: { place: "cinema" } }, { name: "do_action", input: { action: "watch_movie" } });
    expect(out.command).toMatchObject({ type: "act", action: "watch_movie" });
    expect(out.next).toBeUndefined();
  });
  it("invite_along: ask them, with the trip kept for a no", () => {
    expect(turn({ name: "invite_along", input: { name: "Aiko", place: "garden" } }, { name: "go_to", input: { place: "garden" } })).toMatchObject({
      command: { type: "persuade", targetName: "Aiko", goal: "go to THE GARDEN together", trip: { type: "go", zone: "garden" } }
    });
    expect(turn({ name: "invite_along", input: { name: "Ravi", place: "maker_space", action: "drink_coffee" } }).command)
      .toMatchObject({ type: "persuade", trip: { type: "act", action: "drink_coffee", target: null } });
    expect(turn({ name: "invite_along", input: { name: "Nobody", place: "garden" } }).command).toEqual({ type: "go", zone: "garden" });
  });
  it("cooking together keeps its own way (the dish rides on it)", () => {
    expect(turn({ name: "invite_along", input: { name: "Ravi", place: "kitchen", action: "cook" } }).command).toEqual({ type: "act", action: "cook", target: "Ravi" });
  });
  it("'say' is for the player, not for the villager", () => {
    for (const t of buildChatTools(v)) expect((t.input_schema.properties.say as { description: string }).description).toMatch(/person writing to you, in that language.*not the words you will say to a villager/);
  });
  it("just_talk alone is marked as only talk", () => {
    expect(turn({ name: "just_talk", input: { say: "Hi!" } }).talkOnly).toBe(true);
    expect(turn({ name: "go_to", input: { place: "gym" } }, { name: "just_talk", input: { say: "Hi!" } }).talkOnly).toBeUndefined();
  });
});
