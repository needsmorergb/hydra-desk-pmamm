import { cfg } from "./config";
import { fairYes } from "../../shared/pmamm";
import { decide, type Observation, type Proposal } from "../../shared/desk";

export type { Observation, Proposal };

/**
 * Default, deterministic signal (shared/desk.ts): fair YES = P(SOL > strike at
 * expiry) under a driftless lognormal with SIGMA_ANNUAL. Trade when the pm-AMM
 * price differs from fair by more than the 2% fee plus EDGE_MARGIN.
 */
export function deterministic(o: Observation): Proposal {
  return decide(o, cfg);
}

/**
 * Optional LLM proposer (any OpenAI-compatible endpoint). Its answer is parsed
 * as data only; anything malformed becomes "hold". The cage still applies.
 */
export async function llm(o: Observation): Promise<Proposal> {
  const fair = fairYes(o.spot, o.strike, o.secondsLeft, cfg.sigmaAnnual);
  const body = {
    model: cfg.llm.model,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          'You trade a binary prediction market. Reply with JSON only: {"action":"hold"|"buy"|"sell","side":"yes"|"no","usdc":number,"tokens":number,"reason":string}. ' +
          "Swaps pay a 2% fee. A deterministic risk cage will clamp or reject your proposal.",
      },
      { role: "user", content: JSON.stringify({ ...o, modelFairYes: Number(fair.toFixed(4)), sigmaAnnual: cfg.sigmaAnnual }) },
    ],
  };
  try {
    const res = await fetch(`${cfg.llm.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.llm.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { action: "hold", fair, reason: `llm http ${res.status}` };
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = JSON.parse(json.choices?.[0]?.message?.content ?? "{}");
    const side = raw.side === "no" ? "no" : "yes";
    const reason = `llm: ${String(raw.reason ?? "").slice(0, 200)}`;
    if (raw.action === "buy" && Number.isFinite(raw.usdc)) return { action: "buy", side, usdc: Number(raw.usdc), fair, reason };
    if (raw.action === "sell" && Number.isFinite(raw.tokens)) return { action: "sell", side, tokens: Number(raw.tokens), fair, reason };
    return { action: "hold", fair, reason };
  } catch (e) {
    return { action: "hold", fair, reason: `llm error: ${(e as Error).message}` };
  }
}

export const llmEnabled = () => Boolean(cfg.llm.baseUrl && cfg.llm.apiKey && cfg.llm.model);
