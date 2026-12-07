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

async function coingecko(): Promise<SpotReading> {
  const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd");
  if (!res.ok) throw new Error(`coingecko ${res.status}`);
  const body = (await res.json()) as { solana?: { usd?: number } };
  const p = body.solana?.usd;
  if (!p || !Number.isFinite(p)) throw new Error("coingecko: no price");
  return { price: p, source: "coingecko-simple-price", at: new Date().toISOString() };
}

export async function solSpot(): Promise<SpotReading> {
  try {
    return await jupiter();
  } catch (e) {
    return await coingecko();
  }
}
