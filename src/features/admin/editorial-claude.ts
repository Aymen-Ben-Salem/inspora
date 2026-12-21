import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { editorialFields, editorialProposalSchema, validateEditorialProposal } from "./editorial-contract";
import { editorialCacheKey, editorialInstructions, sampledMedia, validatedInput, type EditorialGenerationInput } from "./editorial-generation";

export const CLAUDE_EDITORIAL_MODEL = "claude-opus-5-5";
export const CLAUDE_EDITORIAL_EFFORT = "medium";
// Thinking spends the same output budget as the reply.
export const CLAUDE_EDITORIAL_MAX_TOKENS = 12000;

export function claudeEditorialRequest(input: EditorialGenerationInput): Anthropic.MessageCreateParamsNonStreaming {
  validatedInput(input);
  const { images, ...context } = input;
  const { type, schema } = zodOutputFormat(editorialProposalSchema);
  return {
    model: CLAUDE_EDITORIAL_MODEL,
    max_tokens: CLAUDE_EDITORIAL_MAX_TOKENS,
    thinking: { type: "adaptive" },
    output_config: { effort: CLAUDE_EDITORIAL_EFFORT, format: { type, schema } },
    system: editorialInstructions,
    messages: [{ role: "user", content: [
      ...images.map((image): Anthropic.ImageBlockParam => {
        const [, mediaType, data] = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image.dataUrl)!;
        return { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg" | "image/png" | "image/webp", data } };
      }),
      { type: "text", text: JSON.stringify({ ...context, supportedFields: editorialFields[input.kind], frames: images.map((image) => ({ media: image.mediaIndex ?? null, seconds: image.frameSeconds })) }) },
    ] }],
  };
}

/** Called only after the admin service has reserved budget and checked its cache. */
export async function requestClaudeProposal(
  input: EditorialGenerationInput,
  options: { apiKey: string; fetcher?: typeof fetch; onUsage?: (usage: { input_tokens: number; output_tokens: number }) => void },
) {
  const body = claudeEditorialRequest(input);
  if (!options.apiKey) throw new Error("Claude API access needs setup.");
  const client = new Anthropic({
    apiKey: options.apiKey,
    // Pinned so no other environment variable can redirect the key, replace it or log requests.
    authToken: null,
    baseURL: "https://api.anthropic.com",
    logLevel: "off",
    fetchOptions: { redirect: "error" },
    // A repeated call could be billed twice against one budget reservation.
    maxRetries: 0,
    timeout: 75000,
    ...(options.fetcher ? { fetch: options.fetcher } : {}),
  });
  let message: Anthropic.Message;
  try { message = await client.messages.create(body); }
  // Provider details stay on the server; the admin sees only this message.
  catch { throw new Error("Generation failed. Review API access and usage before retrying."); }
  const usage = { input_tokens: message.usage.input_tokens, output_tokens: message.usage.output_tokens };
  options.onUsage?.(usage);
  if (message.stop_reason === "refusal") throw new Error("Generation was declined. Review the supplied evidence.");
  if (message.stop_reason !== "end_turn") throw new Error("The reply was incomplete.");
  const text = message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
  return {
    proposal: validateEditorialProposal(JSON.parse(text), input.kind, input.taxonomy, sampledMedia(input)),
    responseId: message.id,
    usage,
    cacheKey: editorialCacheKey(input, CLAUDE_EDITORIAL_MODEL, CLAUDE_EDITORIAL_EFFORT),
  };
}
