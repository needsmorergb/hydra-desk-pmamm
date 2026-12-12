# HYDRA Desk · pm-AMM

An AI-agent market maker and trader for short-dated SOL price markets on the
pm-AMM: PREDICT's Solana implementation ([sparkfun-labs/pm-amm](https://github.com/sparkfun-labs/pm-amm))
of [Paradigm's pm-AMM](https://www.paradigm.xyz/2024/11/pm-amm), devnet program
`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, plus a one-tap web page where anyone can trade
against it with a burner wallet.

Built during the Solana Perps & Prediction Markets hackathon, Dec 2026.

> **Status: Solana devnet, test money (mUSDC) only.** Markets are created and resolved by the
> agent's own wallet from a public SOL price API, so resolution is **trust-based** (there is no
> oracle yet). Nothing here touches mainnet.

Context: Hydra is a hosted trading-agent product; this repo is a standalone, MIT-licensed
experiment that shows how an agent of that kind can make markets on the pm-AMM. It shares no code
with Hydra.

## Screenshots

The live app at <https://pmamm-deploy.vercel.app>, desktop (1440x900) on the left and phone (412x915) on the right. The tabs are also reachable by URL hash (`#race`, `#sol`, `#leaderboard`, `#backtest`).

<table>
  <tr><td colspan="2"><b>Scout Race</b>: the hourly race. Five AI-scouted Solana tokens; pick the winner with free devnet mUSDC.</td></tr>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/desktop-race.png" width="620" alt="Scout Race, desktop"></td>
    <td align="center" valign="top"><img src="docs/screenshots/phone-race.png" width="210" alt="Scout Race, phone"></td>
  </tr>
  <tr><td colspan="2"><b>SOL Sandbox</b>: call SOL's next 15 minutes on the pm-AMM, or launch your own devnet market.</td></tr>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/desktop-sol.png" width="620" alt="SOL Sandbox, desktop"></td>
    <td align="center" valign="top"><img src="docs/screenshots/phone-sol.png" width="210" alt="SOL Sandbox, phone"></td>
  </tr>
  <tr><td colspan="2"><b>Season ladder</b>: the weekly leaderboard and the Top 3 podium.</td></tr>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/desktop-leaderboard.png" width="620" alt="Season ladder, desktop"></td>
    <td align="center" valign="top"><img src="docs/screenshots/phone-leaderboard.png" width="210" alt="Season ladder, phone"></td>
  </tr>
  <tr><td colspan="2"><b>Backtest</b>: the Dec 11 run of the desk's fair value on 17,250 real hourly markets.</td></tr>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/desktop-backtest.png" width="620" alt="Backtest, desktop"></td>
    <td align="center" valign="top"><img src="docs/screenshots/phone-backtest.png" width="210" alt="Backtest, phone"></td>
  </tr>
</table>

## Long Tail hackathon (CoinGecko x Superteam, Dec 2026)

For the Long Tail hackathon we added a **backtest** (`backtest/`) that replays the desk's own
decision rule and risk cage on 30 days of hourly "COIN > strike at HH:00Z?" markets for 8 Solana
tokens, priced from CoinGecko's onchain DEX data. It answers one question: how good is the
desk's fair value, and what would its cage have done? CoinGecko is also the live agent's main
price source.

Real-data run on Dec 11 (Nov 10 to Dec 11, 2026): 17,250 markets on SOL, JUP, JTO, RAY, PYTH,
BONK, WIF and POPCAT, strikes at spot and 1% either side.

| Volatility model | Brier, 60 min left | 30 min | 15 min | 5 min |
|---|---|---|---|---|
| Fixed 70% (live desk default) | 0.168 | 0.117 | 0.077 | 0.043 |
| Trailing 24h realised | 0.167 | 0.116 | 0.079 | 0.045 |

Always saying 50% scores 0.250, so the fair value removes about a third of that error with an
hour left and over 80% with five minutes left. The fixed model is a little overconfident in the
tails; the trailing model under-reacts in the middle. Details, charts and limits are in
[backtest/README.md](backtest/README.md).

![Brier score by time left](backtest/docs/brier-by-time-left.png)

### Try it in two minutes

Node 22.18 or newer; no install step and no key needed for the demo.

```bash
cd backtest
npm run demo              # synthetic data, no network: runs the whole pipeline
npm test                  # 27 tests, including a no-lookahead check
cp .env.example .env      # add your own CoinGecko API key to backtest/.env
npm run fetch -- --days 30
npm run run               # writes backtest/out/report.md and summary.json
```

### How the CoinGecko API is used

- **Onchain pools and 5-minute candles** (`/onchain/networks/solana/...`): the busiest Solana
  pool for each token and its USD price, which the desk decides and settles on.
- **Coin data and hourly prices** (`/coins/{id}`, `/coins/{id}/market_chart/range`): each
  token's Solana mint, and an aggregated price to cross-check the pool series.
- **Spot price** (`/simple/price`): the live agent's SOL/USD reading when it lists and resolves
  devnet markets; Jupiter is only the fallback.

The full endpoint list is in [backtest/README.md](backtest/README.md#how-the-coingecko-api-is-used).

### How Solana is used

The markets are pm-AMM markets on Solana (devnet program
`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`); the backtest prices them with the same curve
math the agent uses on-chain, and the price data comes from Solana DEX pools such as Orca and Raydium.
The live devnet transactions are listed under [Proof (devnet)](#proof-devnet).

Data by CoinGecko API.

## What it does

1. **Lists markets.** Every hour (configurable) the agent reads SOL/USD from the CoinGecko API
   (Jupiter Price v3 as fallback), sets a strike near spot and creates
   *"SOL > $X at HH:MMZ?"* on the pm-AMM, seeded with liquidity. The opening price is the agent's
   fair value, not 50/50. The price, its source and the time of the reading are logged.
2. **Trades inside a cage.** Each loop it computes a fair YES price
   (P(SOL > strike at expiry) under a driftless lognormal with an explicit, logged volatility
   `SIGMA_ANNUAL`) and trades when the pm-AMM price is off by more than the 2% fee plus a margin.
   A pluggable decision function proposes; a deterministic **cage** decides:
   - max size per trade and max open USDC per market
   - post-trade price must stay in [0.02, 0.98]
   - size is halved until the trade does not push the price past fair value
   - `minOutput` from an exact pm-AMM quote minus `SLIPPAGE_BPS`
   - sells only of tokens held, capped in USDC; no trades in the last 60 s
   An optional LLM (any OpenAI-compatible endpoint: `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `MODEL`)
   can replace the rule as the proposer. Its reply is parsed as data and goes through the same cage.
3. **Resolves and claims.** On the first loop after expiry it reads the price again, resolves YES
   or NO, logs price/source/lateness, then claims winnings and LP residuals.
4. **Logs everything.** `agent/data/actions.jsonl` has every action with its transaction
   signature; `agent/data/markets.json` holds strike, source and volatility per market. The agent
   exports a public snapshot (`web/public/agent-log.json`) for the web page.

## Why pm-AMM (and not an order book, LMSR, CPMM or parimutuel)

- **Time-decaying liquidity fits short-dated price markets.** As expiry nears, a "SOL above X"
  outcome becomes near-certain and any fixed-liquidity AMM bleeds its LPs to informed traders.
  pm-AMM shrinks liquidity as `L_eff = L0·√(T−t)`, which keeps the LPs' loss-versus-rebalancing
  uniform over the market's life. That is what makes it reasonable for an agent to seed a fresh
  one-hour market every hour.
- **The price is already a normal CDF.** pm-AMM prices YES at `Φ((y−x)/L_eff)`, the same
  Gaussian family as the agent's fair-value model for a price-above-strike question, so agent
  quotes and pool prices are directly comparable, and the per-trade price impact is predictable
  enough to size trades exactly (the cage's overshoot rule depends on this).
- **vs order book:** a one-hour market has no time to attract resting makers; an AMM quotes from
  the first second, and users trade against it without a counterparty being online.
- **vs LMSR:** LMSR has a fixed liquidity parameter and a bounded but time-invariant subsidy; it
  does not adapt to the information arriving near expiry.
- **vs CPMM:** constant-product pools misprice binary outcomes near 0 and 1 and suffer the worst
  LVR right before resolution.
- **vs parimutuel:** no live price, no exit before expiry; pm-AMM lets traders and the agent sell
  back at any time.

## Layout

```
agent/    TypeScript agent + CLI (Node 22, pnpm, runs with tsx)
  src/config.ts   env config (all limits in one place)
  src/price.ts    SOL/USD spot from CoinGecko, Jupiter Price v3 fallback
  src/decide.ts   decision functions: deterministic fair-value rule, optional LLM proposer
  src/cage.ts     deterministic risk cage (the only path to a swap)
  src/chain.ts    keypair, pm-AMM client, balances, faucet
  src/cli.ts      keygen | faucet | status | create | run | trade | resolve | export
  data/           action log (JSONL) and market registry: public data only
web/      static Vite page (burner wallet, faucet, buy/sell/claim, charts, agent log)
backtest/ replays the desk's rule and cage on 30 days of hourly markets from CoinGecko data
          (Long Tail hackathon, Dec 9-15; see backtest/README.md)
shared/   dependency-free pm-AMM math (exact swap quotes, fair value) and the desk's
          decision rule and risk cage, shared by the agent and the backtest
```

The swap quote in `shared/pmamm.ts` reproduces the program's curve the same way the pm-AMM
project's MIT-licensed `examples/helpers/pm-amm-helpers.ts` does; its notice is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Run it

Requirements: Node 22, pnpm 9.

```bash
pnpm install
pnpm agent keygen          # ./keys/agent.json (git-ignored, devnet only)
pnpm agent faucet          # 1,000 mUSDC (+ a little devnet SOL during the event)
pnpm agent create 60       # one 60-minute market, seeded with SEED_USDC
pnpm agent run             # loop: create when none is live, trade, resolve, claim, export log
pnpm agent status
```

Config lives in env vars; see `agent/.env.example`.

RPC: Helius & OrbitFlare (hackathon sponsors) supported via RPC_URL

Any devnet RPC URL works; the default is the public devnet endpoint.

Web page:

```bash
pnpm dev                   # http://localhost:5173
pnpm build                 # static files in web/dist (deploy as-is, e.g. Vercel)
```

Vercel: import the repo with the root directory left at the repo root; `vercel.json` sets
`pnpm build` and output `web/dist` (the page imports `../shared`, so the build needs the whole repo).

`VITE_RPC_URL` sets the page's devnet RPC (public; don't put a keyed URL into a static build you
publish). The page reads the agent's markets on-chain (snapshot list plus a program scan filtered
by the agent as authority) and shows the agent log from the exported snapshot, so the log on a
deployed page is as fresh as the last deploy; market prices and balances are live.

## Proof (devnet)

All transactions below are real devnet transactions on the pm-AMM program. **They are the agent
trading against liquidity it seeded itself, plus one test buy from a fresh browser burner; they
are not third-party traction.**

Agent wallet: [`4BVdhDkJ2p5N4L1zSQGDRcW4dHkBfsU79E3b4b8RycAr`](https://solscan.io/account/4BVdhDkJ2p5N4L1zSQGDRcW4dHkBfsU79E3b4b8RycAr?cluster=devnet)

All times 2026-12-07 UTC. Markets: `3nek7F…` = [SOL > $60.50 at 18:37Z?](https://solscan.io/account/3nek7F8CkYntv2XtBQHMudL9uNeti7SQRB8Ca7Fqd5AC?cluster=devnet) (7 min, resolved NO), `2MJNR3…` = [SOL > $60.50 at 22:31Z?](https://solscan.io/account/2MJNR32JmKk3Pm4dt6shkYEStx3XBKPJpdRmwGSt8Tqv?cluster=devnet) (4 h).

| time | action | market | detail | tx |
|---|---|---|---|---|
| 18:30:36Z | faucet | – |  | [2Y7YV3xDkd…](https://solscan.io/tx/2Y7YV3xDkdf3ksjJqvgnpkzP22147g4RcY789HeTVtr8nuWTSXrDQFr5B7KYTYPH9RqujrpVoP2vLEDGKFAyCgQ1?cluster=devnet) |
| 18:30:41Z | create | 3nek7F… | SOL > $60.50 at 18:37Z? | [2ajPY7qZez…](https://solscan.io/tx/2ajPY7qZezhjNLQoKaDnsU9SvwVwer6Fcs1jnir864R9eCZXrg7UvMqdXrMbxzGc3QDAxz6k4MYtSJY7UER19Nca?cluster=devnet) |
| 18:30:49Z | swap | 3nek7F… | usdcToYes 5.00 in, pm YES 0.766 → 0.783, fair 0.685 (manual) | [4sGjG67YQh…](https://solscan.io/tx/4sGjG67YQhDzkVbBaSGoej3Ku6QNUKT6JHSTK8s5E8ZRWEZsCjM7RZMmA3qgo5j5NLUiSK6mXu4eXFiaaVUtJAsx?cluster=devnet) |
| 18:30:53Z | swap | 3nek7F… | usdcToNo 5.00 in, pm YES 0.783 → 0.728, fair 0.660 (manual) | [25tpf4iz66…](https://solscan.io/tx/25tpf4iz666KenS1fFY7Yd9Bfk8JCxd1LgYNqXs7WFSpGuM8MBp6UTkZR79MU3afxUaG6CT8kYQUKddLcGHSLth5?cluster=devnet) |
| 18:30:57Z | swap | 3nek7F… | yesToUsdc 6.32 in, pm YES 0.728 → 0.709, fair 0.618 (fair-value) | [4cyvtWYwDw…](https://solscan.io/tx/4cyvtWYwDwVGZihwteK4vwR97A2RF2antjLJzUxNE7P4zcm4M1h8T8cQ16MNgnB5GiXJd9kLZuUe6NurxKymdd3k?cluster=devnet) |
| 18:31:09Z | create | 2MJNR3… | SOL > $60.50 at 22:31Z? | [4iFvhTG43b…](https://solscan.io/tx/4iFvhTG43bHjtJjHPVesZp6wwSLWRJ6QmdMJbh11Szxzv5GBNj8knK9TG7MxgyADzbQcQNfEejZzXxTrETgyTyUL?cluster=devnet) |
| 18:31:22Z | swap | 3nek7F… | usdcToNo 10.00 in, pm YES 0.709 → 0.613, fair 0.626 (fair-value) | [8ZPJo5NaJF…](https://solscan.io/tx/8ZPJo5NaJFWa9iU8BDtWpGDwpGvtz5fzdyxKyn1gAFViGoogpBXNg4G9BuSmbZNt6ZGccxWG5S2j1J5w6yS6nYS?cluster=devnet) |
| 18:32:10Z | swap | 3nek7F… | usdcToNo 10.00 in, pm YES 0.613 → 0.526, fair 0.567 (fair-value) | [MyswkFNmwR…](https://solscan.io/tx/MyswkFNmwRRyD7D1WzpZHZ1yfhNfZBSxE6Hd1aFsF6SGjXi359h1DRcdcGKL5YcN1gveYuFvH1f8WV592q89Gqa?cluster=devnet) |
| 18:32:58Z | swap | 3nek7F… | noToUsdc 71.85 in, pm YES 0.526 → 0.795, fair 0.641 (fair-value) | [EhAKZzhVT3…](https://solscan.io/tx/EhAKZzhVT3VPN6KdZ7GLvPN69hcPJKwfqZyHdT6HjxPq4QQpM6G7NT9JS2fukp3LGKA3ZrApGA5fCtZ21Z6dtBZ?cluster=devnet) |
| 18:33:37Z | swap | 3nek7F… | usdcToNo 10.00 in, pm YES 0.794 → 0.659, fair 0.502 (fair-value) | [3NKNotNj9x…](https://solscan.io/tx/3NKNotNj9x1hahYuHcvpTkRESGaja1tCKn9uprMutQHhdW87PLwnr247jp5MjHhKAhzNttYniqiqc8in2CWxbkba?cluster=devnet) |
| 18:33:39Z | swap | 2MJNR3… | usdcToNo 10.00 in, pm YES 0.538 → 0.502, fair 0.497 (fair-value) | [4kbYPjGfjN…](https://solscan.io/tx/4kbYPjGfjNUCNQVMhX7qEQM5jtnXeGF7DoesLUbnxyJsJuSErZxGroZqJBqrD1qA4qM8PERNDNoD4eEFHwK2UnS8?cluster=devnet) |
| 18:34:27Z | swap | 3nek7F… | usdcToNo 10.00 in, pm YES 0.659 → 0.540, fair 0.498 (fair-value) | [5dYMT6csen…](https://solscan.io/tx/5dYMT6csenxZa2DeVaYFGvbJTjzdGyfKkXvnddqr4vhu3spZG2iDK46Eoesd6ehvXMGdngym4GfWdYSQdsYVkT9y?cluster=devnet) |
| 18:34:42Z | swap (browser burner) | 2MJNR3… | usdcToYes from a fresh burner in headless Chromium via the web page | [3go34qvNJj…](https://solscan.io/tx/3go34qvNJj8NeYA7ZY3mngriCygAPrNaqwSZz4W9Pvw3Y7k4qyfeGwE1bs9a9i4MtFb9TjhnrPsh8vJw7gJy2n8?cluster=devnet) |
| 18:35:14Z | swap | 3nek7F… | usdcToNo 7.84 in, pm YES 0.540 → 0.451, fair 0.439 (fair-value) | [xiyaJdBxVA…](https://solscan.io/tx/xiyaJdBxVAxgPa1dFL8PZH6XN5treq5JoqVEMe8TeRJmF3RfEAp57szaQMn5zWZXcsdzoTMUVSVSWq5RHQ5U6C3?cluster=devnet) |
| 18:36:03Z | swap | 2MJNR3… | usdcToNo 10.00 in, pm YES 0.519 → 0.483, fair 0.472 (fair-value) | [2ccRXCThub…](https://solscan.io/tx/2ccRXCThub8rEfvVGTD4JYGjigQgFeXoJWjWxeQUXtGAsRPTVjrrrG6DaVW5vB1sJ4k9yz8ihZJTMAFmK6oygk7C?cluster=devnet) |
| 18:38:23Z | resolve | 3nek7F… | strike $60.5, spot $60.461 (jupiter-price-v3, 42 s after expiry) → NO | [31UHKcwAjL…](https://solscan.io/tx/31UHKcwAjLeZbjQZct2oDVy5xMpW1Utsw9XE4fDjikGH9QSokMYo46kWUUNJeqwKxZitUxrsZuPSuMLzd6pg3pJz?cluster=devnet) |
| 18:38:25Z | claim | 3nek7F… | 76.00 winning NO tokens | [2WDFd4VuDC…](https://solscan.io/tx/2WDFd4VuDC4YqoiNpxsBXB4Zmb8xhw2XuGSccYEKWLqkW59uog2Es8oUKxZE86eDVFo3Fi1HRAqbzSjWeRNaY7fA?cluster=devnet) |
| 18:38:26Z | claim-lp-residuals | 3nek7F… |  | [59prDMyWeu…](https://solscan.io/tx/59prDMyWeuwHjUh6r5njnPM8ftpVLjqBdCe83qsVqxLVDhVczvjhKevTq8RngpQcwhsNTVv2GxxRa2urpwsW393T?cluster=devnet) |

Note on three early trades: the buys at 18:31:22Z (0.709 → 0.613, fair 0.626) and 18:32:10Z (0.613 → 0.526, fair 0.567) and the full NO sell at 18:32:58Z (0.526 → 0.795, fair 0.641) each pushed the price past fair value. That was a cage gap; the fix ("cage clamps sell size and refuses trades that push price past fair value") shipped right after, before the run that produced the later rows. What the later log shows directly is the open-cap rule (the 18:35:14Z buy clamped from 10 to 7.84 mUSDC, then "open cap reached (30.00/30)") and the last-60 s rule (logged as `skip`); no logged trade has needed the past-fair halving yet. The "manual" rows were placed with `pnpm agent trade` to exercise both swap directions before the loop started.

## Honest limits

- Devnet and mUSDC only.
- Resolution is by the agent's wallet (the market authority) from a public price API; a user has to
  trust that. A Pyth or Switchboard resolver is the obvious next step.
- The fair-value model is a plain lognormal with a fixed volatility; it is a baseline, not alpha.
- The agent is both the LP and a trader in its own markets.
- The web log is a static snapshot; prices and balances are read live.

## License

MIT, see [LICENSE](LICENSE).
