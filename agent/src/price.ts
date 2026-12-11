/** SOL/USD spot from public APIs. Every reading carries its source. */
export interface SpotReading {
  price: number;
  source: string;
  at: string; // ISO time the reading was taken
}

const SOL = "So11111111111111111111111111111111111111112";

async function jupiter(): Promise<SpotReading> {
  const url = `https://lite-api.jup.ag/price/v3?ids=${SOL}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`jupiter ${res.status}`);
  const body = (await res.json()) as Record<string, { usdPrice?: number }>;
  const p = body[SOL]?.usdPrice;
  if (!p || !Number.isFinite(p)) throw new Error("jupiter: no price");
  return { price: p, source: "jupiter-price-v3", at: new Date().toISOString() };
}

/**
 * CoinGecko simple/price. Uses COINGECKO_API_KEY when set (demo plan by default,
 * COINGECKO_API_PLAN=pro for the pro host); without a key, the keyless public API.
 * The key goes only in a request header and is never logged.
 */
async function coingecko(): Promise<SpotReading> {
  const key = process.env.COINGECKO_API_KEY?.trim() ?? "";
  const pro = (process.env.COINGECKO_API_PLAN ?? "demo").toLowerCase() === "pro";
  const base = pro ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const headers: Record<string, string> = { accept: "application/json" };
  if (key) headers[pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = key;
  const res = await fetch(`${base}/simple/price?ids=solana&vs_currencies=usd&precision=full`, { headers });
  if (!res.ok) throw new Error(`coingecko ${res.status}`);
  const body = (await res.json()) as { solana?: { usd?: number } };
  const p = body.solana?.usd;
  if (!p || !Number.isFinite(p)) throw new Error("coingecko: no price");
  return { price: p, source: "coingecko-simple-price", at: new Date().toISOString() };
}

/** SOL/USD: CoinGecko first, Jupiter Price v3 if CoinGecko is unreachable. */
export async function solSpot(): Promise<SpotReading> {
  try {
    return await coingecko();
  } catch (e) {
    return await jupiter();
  }
}
