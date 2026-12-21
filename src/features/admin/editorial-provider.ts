import "server-only";
import { CLAUDE_EDITORIAL_EFFORT, CLAUDE_EDITORIAL_MODEL, requestClaudeProposal } from "./editorial-claude";
import { EDITORIAL_MODEL, EDITORIAL_REASONING_EFFORT, requestEditorialProposal } from "./editorial-generation";

// Rates are microdollars per token, which is the same number as dollars per million tokens.
const providers = {
  claude: { keyName: "ANTHROPIC_API_KEY", model: CLAUDE_EDITORIAL_MODEL, effort: CLAUDE_EDITORIAL_EFFORT, rates: { input: 4, output: 20 }, request: requestClaudeProposal },
  // Conservative cache-write input rate; no assumed cached-token discount.
  openai: { keyName: "OPENAI_API_KEY", model: EDITORIAL_MODEL, effort: EDITORIAL_REASONING_EFFORT, rates: { input: 2.5, output: 10 }, request: requestEditorialProposal },
} as const;

/** Claude unless EDITORIAL_PROVIDER=openai. Never falls back to the other provider's key. */
export function editorialProvider() {
  const name = process.env.EDITORIAL_PROVIDER || "claude";
  const provider = name === "claude" || name === "openai" ? providers[name] : null;
  const apiKey = provider && process.env[provider.keyName];
  if (!provider || !apiKey) throw new Error("Editorial generation is not configured yet.");
  return { ...provider, apiKey };
}
