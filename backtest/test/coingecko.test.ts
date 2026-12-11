import { test } from "node:test";
import assert from "node:assert/strict";
import { client, deepestPool, hourlyPrices, poolCloses, solanaMint, WSOL } from "../src/coingecko.ts";

type Call = { url: URL; headers: Record<string, string> };

function mockFetch(handler: (u: URL) => unknown, status = 200) {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: { headers?: Record<string, string> }) => {
    const url = new URL(String(input));
    calls.push({ url, headers: init?.headers ?? {} });
    return new Response(JSON.stringify(handler(url)), { status });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

const env = (o: Record<string, string>) => ({ COINGECKO_MIN_GAP_MS: "0", ...o }) as NodeJS.ProcessEnv;

test("demo key goes in the demo header on the public host, never in the URL", async () => {
  const m = mockFetch(() => ({ symbol: "sol", platforms: {} }));
  try {
    const c = client(env({ COINGECKO_API_KEY: "TESTKEY", COINGECKO_API_PLAN: "demo" }));
    assert.deepEqual(await solanaMint(c, "solana"), { mint: WSOL, symbol: "sol" });
    assert.equal(m.calls[0].url.host, "api.coingecko.com");
    assert.equal(m.calls[0].headers["x-cg-demo-api-key"], "TESTKEY");
    assert.ok(!m.calls[0].url.href.includes("TESTKEY"));
  } finally {
    m.restore();
  }
});

test("pro plan uses the pro host and header; no key sends no header", async () => {
  const m = mockFetch(() => ({ symbol: "bonk", platforms: { solana: "BonkMint" } }));
  try {
    await solanaMint(client(env({ COINGECKO_API_KEY: "K", COINGECKO_API_PLAN: "pro" })), "bonk");
    assert.equal(m.calls[0].url.host, "pro-api.coingecko.com");
    assert.equal(m.calls[0].headers["x-cg-pro-api-key"], "K");
    await solanaMint(client(env({})), "bonk");
    assert.equal(Object.keys(m.calls[1].headers).some((h) => h.startsWith("x-cg")), false);
  } finally {
    m.restore();
  }
});

test("deepestPool prices SOL only against a stablecoin", async () => {
  const m = mockFetch(() => ({
    data: [
      { attributes: { address: "junk", name: "MONERO / SOL", reserve_in_usd: "90000000", volume_usd: { h24: "90000000" } } },
      { attributes: { address: "usdc", name: "SOL / USDC", reserve_in_usd: "20000000", volume_usd: { h24: "30000000" } } },
    ],
  }));
  try {
    const p = await deepestPool(client(env({})), WSOL);
    assert.equal(p.address, "usdc");
  } finally {
    m.restore();
  }
});

test("deepestPool picks the busiest pool with real liquidity", async () => {
  const m = mockFetch(() => ({
    data: [
      { attributes: { address: "small", name: "A / USDC", reserve_in_usd: "1000", volume_usd: { h24: "9000000" } } },
      { attributes: { address: "fat-idle", name: "A / JUNK", reserve_in_usd: "50000000", volume_usd: { h24: "200" } } },
      { attributes: { address: "big", name: "A / SOL", reserve_in_usd: "900000", volume_usd: { h24: "4000000" } }, relationships: { dex: { data: { id: "raydium" } } } },
    ],
  }));
  try {
    const p = await deepestPool(client(env({})), "Mint");
    assert.equal(p.address, "big");
    assert.equal(p.dex, "raydium");
    assert.equal(m.calls[0].url.pathname, "/api/v3/onchain/networks/solana/tokens/Mint/pools");
  } finally {
    m.restore();
  }
});

test("poolCloses pages backwards with before_timestamp and keeps the window", async () => {
  // newest first, like the API; two pages then empty
  const pages: Record<string, number[][]> = {
    "2000": [
      [1900, 1, 1, 1, 19, 0],
      [1600, 1, 1, 1, 16, 0],
    ],
    "1600": [
      [1300, 1, 1, 1, 13, 0],
      [1000, 1, 1, 1, 10, 0],
    ],
  };
  const m = mockFetch((u) => ({ data: { attributes: { ohlcv_list: pages[u.searchParams.get("before_timestamp")!] ?? [] } } }));
  try {
    const rows = await poolCloses(client(env({})), "Pool", "Mint", 1300, 2000);
    assert.deepEqual(rows, [
      [1300, 13],
      [1600, 16],
      [1900, 19],
    ]);
    const q = m.calls[0].url.searchParams;
    assert.equal(q.get("aggregate"), "5");
    assert.equal(q.get("token"), "Mint");
    assert.equal(q.get("currency"), "usd");
    assert.equal(q.get("include_empty_intervals"), "true");
  } finally {
    m.restore();
  }
});

test("hourlyPrices converts milliseconds to seconds", async () => {
  const m = mockFetch(() => ({ prices: [[1_800_000_000_000, 61.5]] }));
  try {
    assert.deepEqual(await hourlyPrices(client(env({})), "solana", 1_799_990_000, 1_800_010_000), [[1_800_000_000, 61.5]]);
  } finally {
    m.restore();
  }
});

test("errors name the path but never the key", async () => {
  const m = mockFetch(() => ({ error: "nope" }), 401);
  try {
    await assert.rejects(solanaMint(client(env({ COINGECKO_API_KEY: "SECRET" })), "solana"), (e: Error) => !e.message.includes("SECRET") && e.message.includes("401"));
  } finally {
    m.restore();
  }
});
