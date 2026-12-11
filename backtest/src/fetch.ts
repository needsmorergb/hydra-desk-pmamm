/**
 * Pulls price history from the CoinGecko API into backtest/data/<coin>.json.
 *
 *   COINGECKO_API_KEY=... node src/fetch.ts [--days 30] [--coins solana,bonk,...]
 *
 * Main series: 5-minute USD candles from each coin's deepest Solana pool
 * (CoinGecko onchain OHLCV). Cross-check: CoinGecko's aggregated hourly price.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { client, deepestPool, hourlyPrices, poolCloses, solanaMint } from "./coingecko.ts";
import type { SeriesFile } from "./series.ts";

export const DEFAULT_COINS = [
  "solana",
  "jupiter-exchange-solana",
  "jito-governance-token",
  "raydium",
  "pyth-network",
  "bonk",
  "dogwifcoin",
  "popcat",
];

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(here, "..", "data");

function arg(name: string, d: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
}

async function main() {
  const days = Number(arg("days", "30"));
  const coins = arg("coins", process.env.BACKTEST_COINS ?? DEFAULT_COINS.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  const toTs = Math.floor(Date.now() / 1000 / 300) * 300;
  const fromTs = toTs - days * 86400 - 86400; // one extra day so trailing vol has history
  const c = client();
  mkdirSync(DATA_DIR, { recursive: true });
  console.log(`CoinGecko ${process.env.COINGECKO_API_PLAN ?? "demo"} plan, key ${process.env.COINGECKO_API_KEY ? "set" : "not set (keyless)"}; ${coins.length} coins, ${days} days`);
  for (const coin of coins) {
    try {
      const { mint, symbol } = await solanaMint(c, coin);
      const pool = await deepestPool(c, mint);
      const candles = await poolCloses(c, pool.address, mint, fromTs, toTs, 5);
      const reference = await hourlyPrices(c, coin, fromTs, toTs);
      const file: SeriesFile = {
        coinId: coin,
        symbol,
        source: `CoinGecko onchain OHLCV, Solana pool ${pool.name} (${pool.dex}) ${pool.address}`,
        stepSecs: 300,
        // a candle that opens at t closes at t + 300: that is when its close is known
        points: candles.map(([t, p]) => ({ t: t + 300, p })),
        reference: reference.map(([t, p]) => ({ t, p })),
        fetchedAt: new Date().toISOString(),
      };
      writeFileSync(path.join(DATA_DIR, `${coin}.json`), JSON.stringify(file));
      console.log(`${coin}: ${file.points.length} 5-min readings from ${pool.name}, ${file.reference!.length} hourly reference prices`);
    } catch (e) {
      console.error(`${coin}: skipped (${(e as Error).message})`);
    }
  }
  console.log(`${c.calls} API calls. Data by CoinGecko API.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
