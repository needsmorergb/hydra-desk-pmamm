import { Loader2, Rocket } from "lucide-react";
import {
  MIN_SOL_FOR_CREATE,
  SANDBOX_DURATION_SECS,
  SANDBOX_SEED_RAW,
  SANDBOX_SEED_USDC,
  type PmAmmState,
} from "../hooks/usePmAmm";
import { utcTime } from "../lib/marketView";

export interface SandboxLauncherProps {
  pm: PmAmmState;
  /** unix seconds, ticked by the workspace */
  now: number;
  /** true when no bot market is live right now (between bot cycles) */
  betweenCycles: boolean;
  /** called after the launch was sent; gets the create signature on success */
  onLaunched?: (sig: string) => void;
  compact?: boolean;
}

/** One-click 15-minute SOL sandbox market on Solana devnet. */
export function SandboxLauncher({ pm, now, betweenCycles, onLaunched, compact = false }: SandboxLauncherProps) {
  const creating = !!pm.busy["create-sandbox"];
  const funding = !!pm.busy["faucet"];
  const busy = creating || funding;
  const needsFund =
    pm.balancesLoaded && (!pm.isFunded || pm.balances.usdc < SANDBOX_SEED_RAW || pm.balances.sol < MIN_SOL_FOR_CREATE);
  const strike = pm.spot !== null ? Math.round(pm.spot * 4) / 4 : null;
  const expiry = utcTime(Math.floor(now) + SANDBOX_DURATION_SECS);
  const question = strike !== null ? `Will SOL finish above $${strike.toFixed(2)} at ${expiry}?` : "--";

  const label = needsFund ? "Get $1,000 Free & Launch 15m Market" : `Launch 15m SOL Market ($${SANDBOX_SEED_USDC} Play Seed)`;
  const busyLabel = funding ? "Claiming $1,000 play money…" : "Creating your market on Solana devnet…";

  const launch = async () => {
    if (busy || !pm.balancesLoaded) return;
    const res = await pm.launchSandboxMarket({ autoFund: needsFund });
    if (res.ok) onLaunched?.(res.sig);
  };

  return (
    <section aria-labelledby="sandbox-title" className="card min-w-0 px-4 py-5 sm:px-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-line bg-well text-accent">
          <Rocket size={18} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="sandbox-title" className={compact ? "text-[17px]" : "text-[20px] leading-tight sm:text-[22px]"}>
            Try It Live: Spin Up Your Own 15-Minute SOL Market
          </h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-fg-muted">
            {betweenCycles
              ? "The bot's recent hourly markets have settled below — launch a real Solana devnet pool in 1 click to test the odds curve yourself, or pick any live devnet pool."
              : "Launch a real Solana devnet pool in 1 click. You set nothing: the target is today's live SOL price and the pool is seeded with play money."}
          </p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="well min-w-0 px-3 py-2.5 sm:col-span-1">
          <dt className="text-[12px] text-fg-faint">Question</dt>
          <dd className="num mt-0.5 text-[14px] leading-snug text-fg">{question}</dd>
        </div>
        <div className="well px-3 py-2.5">
          <dt className="text-[12px] text-fg-faint">Duration</dt>
          <dd className="num mt-0.5 text-[14px] text-fg">15 minutes</dd>
        </div>
        <div className="well px-3 py-2.5">
          <dt className="text-[12px] text-fg-faint">Pool Seed</dt>
          <dd className="num mt-0.5 text-[14px] text-fg">${SANDBOX_SEED_USDC} play mUSDC</dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <button
          type="button"
          onClick={launch}
          disabled={busy || !pm.balancesLoaded}
          aria-busy={busy}
          className={`flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-accent px-5 text-[15px] font-semibold text-ground transition-opacity ${
            busy || !pm.balancesLoaded ? "cursor-not-allowed opacity-50" : "hover:opacity-90"
          }`}
        >
          {busy && <Loader2 size={17} aria-hidden className="animate-spin" />}
          <span>{busy ? busyLabel : pm.balancesLoaded ? label : "Loading your wallet…"}</span>
        </button>
        <p className="text-[12px] leading-snug text-fg-faint">
          {strike === null
            ? "The target is set from the live Jupiter SOL price when you launch."
            : "Target rounds the live Jupiter SOL price to $0.25. Play money only."}
        </p>
      </div>
    </section>
  );
}
