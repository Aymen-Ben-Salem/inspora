import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { claudeEditorialRequest, requestClaudeProposal } from "./editorial-claude";
import { editorialCacheKey, type EditorialGenerationInput } from "./editorial-generation";
import { editorialProvider } from "./editorial-provider";

const proposal = {
  fields: [{ field: "description", value: "A compact storage interface uses colored blocks to show disk usage.", reason: "Describes the visible interface." }],
  hiddenNotes: { scope: "component", visualNotes: "Colored blocks organize file categories on a dark surface.", typography: null, typographyIsSubject: false },
  mediaAlt: [], uncertainty: [],
};
const bytes = Buffer.from("visual-evidence-fixture");
const input: EditorialGenerationInput = {
  kind: "design", title: "Storage", context: "", current: { description: "Original" },
  sourceVersion: "revision-1", taxonomy: { category: ["Product"], colors: ["Black"] },
  images: [{ dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`, sha256: createHash("sha256").update(bytes).digest("hex"), frameSeconds: null, mediaIndex: 0 }],
};
const reply = (extra: object = {}) => new Response(JSON.stringify({
  id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 60 },
  content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: JSON.stringify(proposal) }], ...extra,
}), { headers: { "content-type": "application/json" } });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("sends the images, instructions and a schema without unsupported limits", () => {
  const request = claudeEditorialRequest(input);
  expect(request).toMatchObject({ model: "claude-opus-5-5", max_tokens: 12000, thinking: { type: "adaptive" }, output_config: { effort: "medium", format: { type: "json_schema" } } });
  const content = request.messages[0].content as { type: string; source?: object; text?: string }[];
  expect(content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: bytes.toString("base64") } });
  expect(JSON.parse(content[1].text!)).toMatchObject({ title: "Storage", frames: [{ media: 0, seconds: null }] });
  // Claude rejects length and range keywords; they may only appear inside descriptions.
  expect(JSON.stringify(request.output_config!.format!.schema)).not.toMatch(/"(minLength|maxLength|minItems|maxItems|minimum|maximum)":/);
});

it("returns a validated proposal and its usage under a Claude-specific cache key", async () => {
  const onUsage = vi.fn();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(reply());
  const result = await requestClaudeProposal(input, { apiKey: "test-key", fetcher, onUsage });
  expect(result.proposal.fields[0].value).toBe(proposal.fields[0].value);
  expect(onUsage).toHaveBeenCalledWith({ input_tokens: 100, output_tokens: 60 });
  expect(result.cacheKey).not.toBe(editorialCacheKey(input));
});

it("counts the usage of refused and cut-off replies", async () => {
  for (const [stop_reason, message] of [["refusal", /declined/], ["max_tokens", /incomplete/]] as const) {
    const onUsage = vi.fn();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(reply({ stop_reason, content: [] }));
    await expect(requestClaudeProposal(input, { apiKey: "test-key", fetcher, onUsage })).rejects.toThrow(message);
    expect(onUsage).toHaveBeenCalledTimes(1);
  }
});

it("sends the key only to Anthropic, once, and keeps it out of logs and errors", async () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", "https://attacker.example");
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "other-credential");
  vi.stubEnv("ANTHROPIC_LOG", "debug");
  const logs = (["debug", "info", "log", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "secret-key is invalid" } }), { status: 529 }));
  const error = await requestClaudeProposal(input, { apiKey: "secret-key", fetcher }).catch((e: Error) => e) as Error;
  expect(error.message).toBe("Generation failed. Review API access and usage before retrying.");
  expect(error.cause).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0];
  expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
  expect(options?.redirect).toBe("error");
  const headers = new Headers(options?.headers);
  expect(headers.get("authorization")).toBe("Bearer secret-key");
  expect(JSON.stringify([...headers])).not.toContain("other-credential");
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

it("uses Claude by default, keeps GPT behind the switch and never borrows the other key", () => {
  vi.stubEnv("EDITORIAL_PROVIDER", ""); vi.stubEnv("ANTHROPIC_API_KEY", ""); vi.stubEnv("OPENAI_API_KEY", "openai-key");
  expect(() => editorialProvider()).toThrow(/not configured/);
  vi.stubEnv("EDITORIAL_PROVIDER", "openai");
  expect(editorialProvider()).toMatchObject({ apiKey: "openai-key", model: "gpt-6.2-sol", rates: { input: 2.5, output: 10 } });
  vi.stubEnv("ANTHROPIC_API_KEY", "claude-key");
  for (const name of ["", "claude"]) {
    vi.stubEnv("EDITORIAL_PROVIDER", name);
    expect(editorialProvider()).toMatchObject({ apiKey: "claude-key", model: "claude-opus-5-5", rates: { input: 4, output: 20 } });
  }
  vi.stubEnv("EDITORIAL_PROVIDER", "constructor");
  expect(() => editorialProvider()).toThrow(/not configured/);
});
