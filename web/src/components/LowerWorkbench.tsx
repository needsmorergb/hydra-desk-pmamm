import type { PmAmmState } from "../hooks/usePmAmm";
import { solscanTx } from "../lib/format";

/**
 * Mount point for the lower workbench (decision ledger, resolved markets, your activity).
 * Slice 3 replaces this file; the App wiring and the `pm` prop stay as they are.
 */
export function LowerWorkbench({ pm }: { pm: PmAmmState }) {
  const signed = pm.agentLog.actions.filter((a) => typeof a.sig === "string" && a.sig.length > 0).slice(-8).reverse();
  return (
    <section aria-labelledby="workbench-title" className="mx-auto max-w-6xl px-4 py-6">
      <h2 id="workbench-title" className="font-semibold">
        Recent bot transactions
      </h2>
      {pm.initialLoading ? (
        <span className="skeleton mt-3 block h-24" />
      ) : signed.length === 0 ? (
        <p className="mt-3 text-[14px] text-fg-muted">No signed bot transactions in the exported log yet.</p>
      ) : (
        <ul className="mt-3 space-y-1.5 text-[13px]">
          {signed.map((a) => (
            <li key={a.sig} className="flex gap-3 text-fg-muted">
              <span className="w-28 shrink-0">{a.type ?? ""}</span>
              <a
                href={solscanTx(a.sig!)}
                target="_blank"
                rel="noopener noreferrer"
                className="num truncate text-accent-hi hover:underline"
              >
                {a.sig}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
