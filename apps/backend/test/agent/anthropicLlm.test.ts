import { describe, it, expect } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { AnthropicLlmClient } from "../../src/agent/anthropicLlm.js";

function fakeSdk(content: unknown[]) {
  const calls: Record<string, unknown>[] = [];
  const sdk = {
    messages: {
      create: async (req: Record<string, unknown>) => {
        calls.push(req);
        return { content, stop_reason: "tool_use" };
      }
    }
  } as unknown as Anthropic;
  return { sdk, calls };
}

describe("AnthropicLlmClient.generateWithTools", () => {
  it("returns the spoken text and every tool call", async () => {
    const { sdk, calls } = fakeSdk([
      { type: "text", text: "On my way!" },
      { type: "tool_use", id: "t1", name: "go_to", input: { place: "maker_space" } },
      { type: "tool_use", id: "t2", name: "remember_fact", input: { fact: "Owner loves tea" } }
    ]);
    const llm = new AnthropicLlmClient("claude-haiku-4-5", sdk);
    const turn = await llm.generateWithTools("hi", [
      { name: "go_to", description: "go", input_schema: { type: "object", properties: {} } }
    ]);
    expect(turn).toEqual({
      text: "On my way!",
      toolCalls: [
        { name: "go_to", input: { place: "maker_space" } },
        { name: "remember_fact", input: { fact: "Owner loves tea" } }
      ]
    });
    expect(calls[0]).toMatchObject({ model: "claude-haiku-4-5", tool_choice: { type: "auto" } });
    expect((calls[0].tools as { name: string }[])[0].name).toBe("go_to");
  });

  it("returns empty text when the model only called a tool", async () => {
    const { sdk } = fakeSdk([{ type: "tool_use", id: "t1", name: "stay_here", input: {} }]);
    const turn = await new AnthropicLlmClient("claude-haiku-4-5", sdk).generateWithTools("stay", []);
    expect(turn).toEqual({ text: "", toolCalls: [{ name: "stay_here", input: {} }] });
  });
});

describe("AnthropicLlmClient: short village answers, no hidden thinking (checked against the live API)", () => {
  // Claude Haiku 5.5 thinks by default: on a 512-token budget the thinking ate the
  // answer and a persuasion's JSON came back cut in half. Each model family turns
  // thinking off its own way; {type:"disabled"} is a 400 on Sonnet 5.5, Opus 5.5 and Fable.
  const req = async (model: string, tools = false) => {
    const { sdk, calls } = fakeSdk([{ type: "text", text: "ok" }]);
    const llm = new AnthropicLlmClient(model, sdk);
    if (tools) await llm.generateWithTools("hi", []);
    else expect(await llm.generate("hi")).toBe("ok");
    return calls[0];
  };

  it("Haiku 5.5 (and older): thinking disabled", async () => {
    expect(await req("claude-haiku-5-5")).toMatchObject({ thinking: { type: "disabled" }, max_tokens: 512 });
    expect(await req("claude-haiku-5-5", true)).toMatchObject({ thinking: { type: "disabled" }, max_tokens: 1024 });
  });

  it("Sonnet 5.5: thinking only between tools", async () => {
    expect(await req("claude-sonnet-5-5")).toMatchObject({ thinking: { type: "between_tools" } });
  });

  it("Opus 5.5 and Fable: adaptive at low effort, with room for the thinking", async () => {
    for (const model of ["claude-opus-5-5", "claude-fable-5-1"]) {
      const c = await req(model);
      expect(c).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "low" } });
      expect(c.max_tokens as number).toBeGreaterThanOrEqual(2048);
    }
  });

  it("a model that refuses the thinking setting: asked again without it, and remembered", async () => {
    const calls: Record<string, unknown>[] = [];
    const sdk = {
      messages: {
        create: async (r: Record<string, unknown>) => {
          calls.push(r);
          if (r.thinking) throw Object.assign(new Error("400 thinking.type.disabled is not supported for this model"), { status: 400 });
          return { content: [{ type: "text", text: "ok" }] };
        }
      }
    } as unknown as Anthropic;
    const llm = new AnthropicLlmClient("claude-future-9", sdk);
    expect(await llm.generate("a")).toBe("ok");
    expect(await llm.generate("b")).toBe("ok");
    expect(calls.map((c) => Boolean(c.thinking))).toEqual([true, false, false]);
    expect(calls[1].max_tokens as number).toBeGreaterThanOrEqual(2048);
  });

  it("other errors are not retried", async () => {
    const sdk = { messages: { create: async () => { throw Object.assign(new Error("401 invalid x-api-key"), { status: 401 }); } } } as unknown as Anthropic;
    await expect(new AnthropicLlmClient("claude-haiku-5-5", sdk).generate("a")).rejects.toThrow(/401/);
  });
});
