/**
 * AI providers (tracker P10-01). Server only: the key never reaches the
 * browser. The rest of the app talks to `AiProvider`, so the provider can be
 * changed without touching features.
 *
 * Chosen with the AI_PROVIDER secret (the owner hasn't picked one yet):
 *   off (default)  nothing is sent anywhere; AI help says it isn't switched on.
 *   lovable        Lovable's AI gateway (the project rule in AGENTS.md), with
 *                  LOVABLE_API_KEY, which Lovable provides. AI_MODEL picks the
 *                  model (default google/gemini-2.5-flash).
 * Another provider is one more entry in `pickProvider`.
 */
import type { AiMessage } from "@/domain/ai-safety";

export interface AiCompletion {
  text: string;
  tokens: number | null;
  model: string;
}

export class AiProviderError extends Error {
  /** busy: rate limited or out of credit; unavailable: anything else. */
  constructor(readonly reason: "busy" | "unavailable") {
    super(reason);
  }
}

export interface AiProvider {
  name: string;
  complete(input: {
    system: string;
    messages: AiMessage[];
    maxTokens: number;
  }): Promise<AiCompletion>;
}

const GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";
const DEFAULT_MODEL = "google/gemini-2.5-flash";

function lovableGateway(apiKey: string, model: string): AiProvider {
  return {
    name: "lovable",
    async complete({ system, messages, maxTokens }) {
      const res = await fetch(GATEWAY, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, ...messages],
          max_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(45_000),
      }).catch(() => null);
      if (!res) throw new AiProviderError("unavailable");
      // 429: too many requests; 402: the workspace is out of AI credit.
      if (res.status === 429 || res.status === 402) throw new AiProviderError("busy");
      if (!res.ok) throw new AiProviderError("unavailable");
      const body = (await res.json().catch(() => null)) as {
        choices?: { message?: { content?: unknown } }[];
        usage?: { total_tokens?: unknown };
        model?: unknown;
      } | null;
      const text = body?.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new AiProviderError("unavailable");
      const tokens = body?.usage?.total_tokens;
      return {
        text,
        tokens: typeof tokens === "number" ? tokens : null,
        model: typeof body?.model === "string" ? body.model : model,
      };
    },
  };
}

export interface ProviderSetup {
  provider: "off" | "lovable";
  model: string | null;
  keyPresent: boolean;
}

export function providerSetup(): ProviderSetup {
  const choice = (process.env["AI_PROVIDER"] ?? "off").trim().toLowerCase();
  if (choice === "lovable") {
    return {
      provider: "lovable",
      model: process.env["AI_MODEL"]?.trim() || DEFAULT_MODEL,
      keyPresent: Boolean(process.env["LOVABLE_API_KEY"]),
    };
  }
  return { provider: "off", model: null, keyPresent: false };
}

/** The provider to use, or null when AI is switched off on the server. */
export function pickProvider(): AiProvider | null {
  const setup = providerSetup();
  if (setup.provider === "lovable" && setup.keyPresent) {
    return lovableGateway(process.env["LOVABLE_API_KEY"]!, setup.model!);
  }
  return null;
}
