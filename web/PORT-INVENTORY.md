# Premium redesign: function inventory (presentation port)

Rule: `web/src/lib/**`, `web/src/hooks/**`, `web/src/scene/**`, `shared/**`, `agent/**` are untouched. Every function below keeps its component, logic and loading/error states; the redesign re-skins them (tokens, plates, type) and replaces the shells.

| Function | Component (unchanged logic) | New home / presentation |
|---|---|---|
| Wallet popover: address, copy, new burner (confirm), Get $1,000 faucet, inline ok/err (FaucetError text carries 429 retry-after and 503 `faucet_low_sol`) | `WalletPopover.tsx` | Wallet pill in the premium header (`pm-wallet`), popover under it (phone: full-width sheet below the 64px header). Pill shows `Wallet` while balances load, `Free $1,000` when unfunded, `$balance` when funded |
| Devnet / live badge | `Navbar.tsx` | `pm-net` chip "Devnet · test mUSDC" + status. LIVE shows only when a race is tradable or a market is unexpired and unresolved (App derives it from `usePmRace` + `pm.markets`); else Idle / Syncing / RPC error |
| Buy / sell order ticket | `OrderTicket.tsx` | SOL Sandbox ticket card (right column), plate styling via `.card`; loading ("Loading your wallet..."), blocked and error notes kept |
| Launch 15m market | `SandboxLauncher.tsx` (inside `TradingWorkspace`) | SOL Sandbox, above the market card |
| Race-leg pools, bet drawer, receipt | `RaceView.tsx` (`LegRow`, `BetDrawer`, `RaceReceipt`) | Scout Race page |
| Copy share link | `TradingWorkspace.tsx` (`copyText`/`marketShareUrl`), `TradeReceipt.tsx` | unchanged position in market card + receipt |
| 3D surface | `Surface3D.tsx` via `MarketChartPanel.tsx` | SOL Sandbox chart card, "3D Pool" tab (lazy, same fallbacks) |
| Past / settled bot markets | `SettledMarkets.tsx` (`LowerWorkbench`) | SOL Sandbox lower workbench |
| Agent log / decision ledger | `DecisionLedger.tsx` | SOL Sandbox lower workbench |
| Claim @handle | `MyArenaHud.tsx` (`HandleClaim`) | Season HUD above Race and Season ladder views |
| Share flex card | `FlexCardModal.tsx` (+ `lib/flexCard.ts`) | Opened from HUD / race receipt; canvas still paints with Archivo + IBM Plex, so those `@font-face` stay registered |
| Claim winnings | `ClaimActions.tsx`, `RaceView.tsx` `ClaimButton` | settled market rows and the race claim bar |
| Leaderboard / podium | `LeaderboardView.tsx`, `ArenaBanner.tsx` | "Season ladder" tab |
| Toasts | `App.tsx` `Toasts` | unchanged, rounded 16px |

## Shell changes (new)
- Header, app tabs (Scout Race, SOL Sandbox, Season ladder), SOL Sandbox intro (`Hero.tsx`) and Scout Race stage (`RaceView.tsx` top) use the premium kit classes (`n-*`, `pm-*`, `sb-*`) from `src/styles/premium/`, imported into a `premium` CSS layer so Tailwind utilities still win.
- Tailwind theme tokens remapped to the premium palette (bg `#06070a`, cobalt/electric/ice, Geist + Geist Mono) so every existing component picks up the new look.
- Cut per the concept: aurora, scan grid, sonar/shimmer loops, gold trophy colours, anime hero in the race stage.

## Position refresh after a confirmed trade
`usePmAmm` already `await refresh()`s inside `executeTrade`, but the Sell tab read 0 held until the 20 s poll (RPC had not yet surfaced the new token balance at that moment). Hooks expose `pm.refresh()`, so `OrderTicket` and the race `BetDrawer` now call `pm.refresh()` immediately and once more 2.5 s after a confirmed trade. No hook edits.

## Gaps / not ported
- No Studio (light) theme and no theme toggle: the Tailwind-based functional components are dark-only.
- No countdown ring, lane FLIP reorder, settle sequence, particle backdrop or sticky phone pick bar from the static mock: these need new state wiring in `RaceView` and were not ported in this pass. The existing race lane/bet UI is kept.
- No "next race time", "arm a pick" or notify-me (backend does not exist; the mock shows `--`).
- `Footer.tsx` / `HydraTeaser.tsx` are re-skinned by tokens only; the mock's 6-column footer is not reproduced. The HYDRA character image remains in `HydraTeaser`.
- Local `pnpm dev` logs CORS errors for `backend.hydraswarm.si` (origin allow-list excludes localhost); the app falls back to the static race log.
