# Backtest: the desk on resolved markets, with CoinGecko data

Built Dec 9–15, 2026 for the CoinGecko x Superteam Long Tail hackathon. It is new work on
top of the prediction desk in this repo (which went to the Solana hackathon on Dec 8).

**Question it answers:** if the desk had been running hourly "COIN > strike at HH:00Z?"
markets on Solana tokens for the last 30 days, how good were its fair values, and what would
its own rule and risk cage have done?

## How it works

1. **Data (CoinGecko API).** For each coin, `fetch` looks up its Solana mint, finds its busiest
   Solana pool through CoinGecko's onchain data (most 24h volume among pools with at least
   $50k of liquidity; SOL is priced only against USDC or USDT), and downloads 5-minute USD candles for that
   pool. It also pulls CoinGecko's aggregated hourly price to cross-check the pool series.
2. **Markets.** Every hour it opens three markets per coin, with strikes at spot and 1% either
   side, exactly like `pnpm agent create`: strike rounded, pool opened at the model's fair
   value, `SEED_USDC` deep, on the pm-AMM curve in `shared/pmamm.ts`.
3. **Decisions.** Every 5 minutes it asks the same decision rule and risk cage the live agent
   uses (`shared/desk.ts`; the agent's `cage.ts` and `decide.ts` now call it), replays any
   trade on the curve, and logs the decision.
4. **Resolution.** At expiry it settles on the price known then, and logs how old that reading
   was. A missing or stale reading (over 10 minutes) skips the market rather than guessing.
5. **Two volatility models.** The live desk's fixed `SIGMA_ANNUAL` and a trailing 24-hour
   realised volatility. Both only see data from before each decision: no lookahead.

## Output (`backtest/out/`)

- `report.md`: Brier score and log loss at 60, 30, 15 and 5 minutes left; a calibration
  table; a per-coin table; the desk's P&L, fees and worst market.
- `summary.json`: the same numbers, for the web page.
- `decisions.jsonl.gz`: the decision log (gzipped; `decisions-sample.jsonl` holds one traded market). One line per decision with the market, time, spot,
  when that spot was read and how stale it was, sigma, fair value, pool price, the proposal
  and its reason, and the cage's verdict and order. One line per market with its outcome,
  forecasts and P&L.

## Run it

Node 22.18 or newer (it runs TypeScript directly; no build step, no dependencies).

```bash
cd backtest
pnpm demo                 # synthetic data, no key, no network: proves the pipeline end to end
pnpm test                 # 27 tests, including a no-lookahead check
cp .env.example .env      # then put your CoinGecko key in .env (read automatically)
pnpm fetch -- --days 30   # about 12 API calls per coin; demo plan rate limit respected
pnpm run run              # writes out/report.md, out/summary.json, out/decisions.jsonl
```

## Results (real data, run Dec 11, 2026)

Nov 10 to Dec 11, 2026, 8 coins (SOL, JUP, JTO, RAY, PYTH, BONK, WIF, POPCAT), 17,250 markets,
about 96 API calls on a paid plan. The files in `out/` in this repo are from the synthetic demo;
run `pnpm fetch` and `pnpm run run` with your own key to reproduce these.

| Model | Brier, 60m left | 30m | 15m | 5m |
|---|---|---|---|---|
| fixed-0.7 | 0.1678 | 0.1166 | 0.0768 | 0.0434 |
| trailing-24h | 0.1666 | 0.1158 | 0.0785 | 0.0454 |

![Brier score by time left](docs/brier-by-time-left.png)

- **Accuracy.** Against always saying 50% (0.250), the Brier skill is about 0.33 with an hour
  left and 0.82 with five minutes left.
- **Calibration.** The fixed model is overconfident in the tails: when it says 91%, YES happens
  85% of the time. The trailing model under-reacts in the middle: when it says 24%, YES happens
  16% of the time.
- **Desk.** About 86,000 trades per model; the worst single market lost $30. The isolated-pool
  P&L ($329k fixed, $210k trailing) only shows the model beat a stale price after fees; see the
  limits below. It is not a return forecast.

![Calibration with 60 minutes left](docs/calibration-60m.png)

Pools used: SOL/USDC (Orca), JUP/SOL (Orca), JTO/JitoSOL (Orca), RAY/SOL (Raydium CLMM),
PYTH/SOL, BONK/SOL (Orca), WIF/SOL (Raydium), POPCAT/SOL (Raydium).

## How the CoinGecko API is used

| Endpoint | What for |
|---|---|
| `/coins/{id}` | Solana mint of each coin |
| `/onchain/networks/solana/tokens/{mint}/pools` | the busiest Solana pool for that mint (24h volume, at least $50k liquidity) |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5` | 5-minute USD candles: the price the desk decides and settles on |
| `/coins/{id}/market_chart/range` | aggregated hourly price, to check the pool series |
| `/simple/price` (live agent) | SOL/USD spot for live markets; Jupiter Price v3 is only the fallback |

The key is read from `COINGECKO_API_KEY` and sent only as a request header. It is never logged,
written to disk or put in a URL, and `.env` is git-ignored.

## How Solana is used

The markets are pm-AMM markets on Solana (devnet program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`),
priced with the same curve math the live agent uses on-chain. The prices come from Solana DEX
pools, read through CoinGecko's onchain API.

## Limits, said plainly

- Nobody else trades in the simulated pools, so the pool price only moves when the desk trades.
  The P&L therefore measures whether the model's updates beat a stale price after the 2% fee.
  It is not a forecast of live returns. The calibration scores do not depend on the pool.
- The pool's opening reserves follow pm-AMM's value function (value = L·φ(u)); the on-chain
  program's exact initialisation may differ slightly, which only changes depth.
- A 5-minute candle close is a DEX pool price, not an exchange index. The report shows its median
  gap to CoinGecko's aggregated hourly price for each coin.

Data by CoinGecko API.
