/**
 * Minimal CoinGecko API client for the backtest.
 *
 * Key handling: the key is read from COINGECKO_API_KEY at call time and sent
 * only as a request header. It is never logged, written to disk or put in a URL.
 * COINGECKO_API_PLAN picks the host: "demo" (api.coingecko.com, the default) or
 * "pro" (pro-api.coingecko.com). Without a key the public keyless API is used.
 */

export interface Client {
  get<T>(path: string, query?: Record<string, string | number | boolean>): Promise<T>;
  calls: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function client(env: NodeJS.ProcessEnv = process.env): Client {
  const key = env.COINGECKO_API_KEY?.trim() ?? "";
  const plan = (env.COINGECKO_API_PLAN ?? "demo").toLowerCase();
  const base = plan === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const header = plan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key";
  // stay under the demo plan's per-minute limit by default
  const gapMs = Number(env.COINGECKO_MIN_GAP_MS ?? (plan === "pro" ? 250 : 2200));
  let last = 0;
  const c: Client = {
    calls: 0,
    async get<T>(path: string, query: Record<string, string | number | boolean> = {}) {
      const url = new URL(base + path);
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
      for (let attempt = 0; ; attempt++) {
        const wait = last + gapMs - Date.now();
        if (wait > 0) await sleep(wait);
        last = Date.now();
        c.calls++;
        const res = await fetch(url, { headers: { accept: "application/json", ...(key ? { [header]: key } : {}) } });
        if (res.ok) return (await res.json()) as T;
        if ((res.status === 429 || res.status >= 500) && attempt < 4) {
          await sleep(5000 * 2 ** attempt);
          continue;
        }
        // the URL never holds the key, so it is safe to show
        throw new Error(`CoinGecko ${res.status} for ${url.pathname}${url.search}`);
      }
    },
  };
  return c;
}

/** Wrapped SOL mint, used for SOL's own pools. */
export const WSOL = "So11111111111111111111111111111111111111112";

/** The coin's Solana mint from /coins/{id}. */
export async function solanaMint(c: Client, coinId: string): Promise<{ mint: string; symbol: string }> {
  const r = await c.get<{ symbol: string; platforms?: Record<string, string> }>(`/coins/${encodeURIComponent(coinId)}`, {
    localization: false,
    tickers: false,
    market_data: false,
    community_data: false,
    developer_data: false,
    sparkline: false,
  });
  if (coinId === "solana") return { mint: WSOL, symbol: r.symbol };
  const mint = r.platforms?.solana;
  if (!mint) throw new Error(`${coinId} has no Solana mint on CoinGecko`);
  return { mint, symbol: r.symbol };
}

export interface PoolInfo {
  address: string;
  name: string;
  reserveUsd: number;
  dex: string;
}

/**
 * The Solana pool to price a mint from, using CoinGecko's onchain data.
 * Pools are ranked by 24-hour volume, not reported liquidity, because a thin
 * pool can report a large reserve (for SOL the "deepest" pool by reserve was
 * a MONERO / SOL pool with six days of history). Pools under $50k of liquidity
 * are dropped. For SOL itself only a pool against USDC or USDT counts.
 */
export async function deepestPool(c: Client, mint: string): Promise<PoolInfo> {
  const r = await c.get<{
    data: {
      attributes: { address: string; name: string; reserve_in_usd: string | null; volume_usd?: { h24?: string | null } };
      relationships?: { dex?: { data?: { id?: string } } };
    }[];
  }>(`/onchain/networks/solana/tokens/${mint}/pools`, { page: 1 });
  const all = r.data
    .map((d) => ({
      address: d.attributes.address,
      name: d.attributes.name,
      reserveUsd: Number(d.attributes.reserve_in_usd ?? 0),
      volumeUsd: Number(d.attributes.volume_usd?.h24 ?? 0),
      dex: d.relationships?.dex?.data?.id ?? "",
    }))
    .filter((p) => p.address);
  if (all.length === 0) throw new Error(`no Solana pools for ${mint}`);
  const stable = /\b(USDC|USDT)\b/i;
  let pools = all.filter((p) => p.reserveUsd >= 50_000);
  if (mint === WSOL) pools = pools.filter((p) => stable.test(p.name));
  if (pools.length === 0) pools = all;
  pools.sort((a, b) => b.volumeUsd - a.volumeUsd || b.reserveUsd - a.reserveUsd);
  const { volumeUsd: _v, ...pool } = pools[0];
  return pool;
}

/**
 * 5-minute USD candles for `mint` in a Solana pool, from `fromTs` to `toTs`,
 * paged backwards with before_timestamp. Returns [openTime, close] pairs.
 */
export async function poolCloses(c: Client, pool: string, mint: string, fromTs: number, toTs: number, aggregateMin = 5): Promise<[number, number][]> {
  const rows = new Map<number, number>();
  let before = toTs;
  for (let page = 0; page < 200 && before > fromTs; page++) {
    const r = await c.get<{ data: { attributes: { ohlcv_list: number[][] } } }>(`/onchain/networks/solana/pools/${pool}/ohlcv/minute`, {
      aggregate: aggregateMin,
      before_timestamp: before,
      limit: 1000,
      currency: "usd",
      token: mint,
      include_empty_intervals: true,
    });
    const list = r.data?.attributes?.ohlcv_list ?? [];
    if (list.length === 0) break;
    let oldest = Infinity;
    for (const [t, , , , close] of list) {
      if (t >= fromTs && t < toTs) rows.set(t, close);
      oldest = Math.min(oldest, t);
    }
    if (!(oldest < before)) break;
    before = oldest;
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]);
}

/** CoinGecko's aggregated hourly price for a coin (used to cross-check the pool series). */
export async function hourlyPrices(c: Client, coinId: string, fromTs: number, toTs: number): Promise<[number, number][]> {
  const out: [number, number][] = [];
  const span = 90 * 86400; // automatic hourly granularity up to 90 days
  for (let a = fromTs; a < toTs; a += span) {
    const r = await c.get<{ prices: [number, number][] }>(`/coins/${encodeURIComponent(coinId)}/market_chart/range`, {
      vs_currency: "usd",
      from: a,
      to: Math.min(a + span, toTs),
    });
    for (const [ms, p] of r.prices ?? []) out.push([Math.floor(ms / 1000), p]);
  }
  return out;
}
