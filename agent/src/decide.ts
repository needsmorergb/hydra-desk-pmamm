import { cfg, FEE } from "./config";
import { fairYes } from "../../shared/pmamm";

/** What the decision function sees. */
export interface Observation {
  marketPda: string;
  name: string;
  strike: number;
  spot: number;
  spotSource: string;
  secondsLeft: number;
  pmPriceYes: number;
  holdingYes: number; // raw units
  holdingNo: number;
}

/** A proposal. The cage decides whether (and how much of) it happens. */
export type Proposal =
  | { action: "hold"; reason: string; fair?: number }
  | { action: "buy"; side: "yes" | "no"; usdc: number; reason: string; fair: number }
  | { action: "sell"; side: "yes" | "no"; tokens: number; reason: string; fair: number };

/**
 * Default, deterministic signal: fair YES = P(SOL > strike at expiry) under a
 * driftless lognormal with SIGMA_ANNUAL. Trade when the pm-AMM price differs
 * from fair by more than the 2% fee plus EDGE_MARGIN.
 */
export function deterministic(o: Observation): Proposal {
  const fair = fairYes(o.spot, o.strike, o.secondsLeft, cfg.sigmaAnnual);
  const need = FEE + cfg.edgeMargin;
  const p = o.pmPriceYes;
  // unwind first when the edge has flipped against a held side
  if (o.holdingYes > 0 && p - fair > need) {
    return { action: "sell", side: "yes", tokens: o.holdingYes, fair, reason: `YES rich: pm ${p.toFixed(3)} > fair ${fair.toFixed(3)} + ${need}` };
  }
  if (o.holdingNo > 0 && fair - p > need) {
    return { action: "sell", side: "no", tokens: o.holdingNo, fair, reason: `NO rich: pm ${p.toFixed(3)} < fair ${fair.toFixed(3)} - ${need}` };
  }
  if (fair - p > need) {
    return { action: "buy", side: "yes", usdc: cfg.maxTradeUsdc, fair, reason: `YES cheap: fair ${fair.toFixed(3)} vs pm ${p.toFixed(3)}` };
  }
  if (p - fair > need) {
    return { action: "buy", side: "no", usdc: cfg.maxTradeUsdc, fair, reason: `NO cheap: fair ${fair.toFixed(3)} vs pm ${p.toFixed(3)}` };
  }
  return { action: "hold", fair, reason: `|pm ${p.toFixed(3)} - fair ${fair.toFixed(3)}| <= ${need}` };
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
