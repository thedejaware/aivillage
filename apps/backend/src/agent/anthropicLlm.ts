import Anthropic from "@anthropic-ai/sdk";
import type { LlmClient, LlmTool, ToolTurn } from "@aivillage/shared";

/**
 * Village answers are short JSON or a few sentences. Newer Claude models think
 * first by default; that hidden thinking used up the token budget and cut the
 * answer in half (and is billed as output). Each model family turns it off its
 * own way (checked against the live API, 2026-10-24): Haiku 5.5 and older take
 * "disabled", Sonnet 5.5 takes "between_tools", Opus 5.5 and Fable can only go
 * to adaptive thinking at low effort, so they get room for it.
 */
interface ThinkingSetup {
  params: Record<string, unknown>;
  /** extra output budget on top of the answer's own */
  extraTokens: number;
}

function thinkingFor(model: string): ThinkingSetup {
  if (/sonnet-5-5/.test(model)) return { params: { thinking: { type: "between_tools" } }, extraTokens: 0 };
  if (/opus-5-5|fable/.test(model)) {
    return { params: { thinking: { type: "adaptive" }, output_config: { effort: "low" } }, extraTokens: 2048 };
  }
  return { params: { thinking: { type: "disabled" } }, extraTokens: 0 };
}

/** Without any thinking setting a model may think as it likes: leave room for that. */
const NO_SETUP: ThinkingSetup = { params: {}, extraTokens: 2048 };

/** A 400 about the thinking setting (a model we don't know yet). */
const rejectsThinking = (e: unknown): boolean =>
  (e as { status?: number }).status === 400 && /thinking|effort|output_config/i.test(String((e as Error).message));

/**
 * Real LLM brain backed by Claude (the model the player chose; Haiku by default).
 * The key comes from the player's settings (never hard-code it).
 */
export class AnthropicLlmClient implements LlmClient {
  private readonly client: Anthropic;
  private setup: ThinkingSetup;

  constructor(private readonly model = "claude-haiku-5-5", client?: Anthropic) {
    this.client = client ?? new Anthropic(); // picks up ANTHROPIC_API_KEY from env
    this.setup = thinkingFor(model);
  }

  /** Send a request with this model's thinking setup; if the model refuses it, once more without (and remember). */
  private async create(req: Record<string, unknown>, answerTokens: number): Promise<Anthropic.Message> {
    const send = (s: ThinkingSetup) =>
      this.client.messages.create({ ...req, ...s.params, model: this.model, max_tokens: answerTokens + s.extraTokens } as never) as Promise<Anthropic.Message>;
    try {
      return await send(this.setup);
    } catch (e) {
      if (this.setup === NO_SETUP || !rejectsThinking(e)) throw e;
      this.setup = NO_SETUP;
      return send(this.setup);
    }
  }

  async generate(prompt: string): Promise<string> {
    const res = await this.create({ messages: [{ role: "user", content: prompt }] }, 512);
    const block = res.content.find((b) => b.type === "text");
    return block && block.type === "text" ? block.text : "";
  }

  /**
   * One turn with tool use. We execute the tools ourselves (move the twin,
   * remember facts) and never send results back — the spoken text that comes
   * with the calls is the reply.
   */
  async generateWithTools(prompt: string, tools: LlmTool[]): Promise<ToolTurn> {
    const res = await this.create(
      { tools: tools as Anthropic.Tool[], tool_choice: { type: "auto" }, messages: [{ role: "user", content: prompt }] },
      1024
    );
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    const toolCalls = res.content
      .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
      .map((b) => ({ name: b.name, input: (b.input ?? {}) as Record<string, unknown> }));
    return { text, toolCalls };
  }
}
