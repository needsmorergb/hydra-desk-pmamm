import type { PmAmmState } from "../hooks/usePmAmm";
import { marketName } from "../lib/solana";

/**
 * Mount point for the trading workspace (market picker, odds, bet ticket).
 * Slice 2 replaces this file; the App wiring and the `pm` prop stay as they are.
 */
export function TradingWorkspace({ pm }: { pm: PmAmmState }) {
  const open = pm.markets.filter((m) => !m.acct.resolved);
  return (
    <section aria-labelledby="workspace-title" className="mx-auto max-w-6xl px-4 py-6">
      <h2 id="workspace-title" className="font-semibold">
        Live markets
      </h2>
      {pm.initialLoading ? (
        <div className="mt-3 space-y-2">
          <span className="skeleton block h-12" />
          <span className="skeleton block h-12" />
        </div>
      ) : open.length === 0 ? (
        <p className="mt-3 text-[14px] text-fg-muted">No open markets on devnet right now.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {open.map((m) => (
            <li key={m.key} className="card px-4 py-3 text-[14px] text-fg-muted">
              {marketName(m)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
