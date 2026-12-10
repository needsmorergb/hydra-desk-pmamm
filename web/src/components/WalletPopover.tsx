import { useEffect, useRef, useState } from "react";
import { Check, Copy, Droplets, ExternalLink, KeyRound, LoaderCircle } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import { fmtUsdc, shortAddr, solscanAcct } from "../lib/format";

type Props = {
  pm: PmAmmState;
  onClose: () => void;
};

/**
 * Burner wallet panel: balances, address, faucet and "new burner".
 * Opens under the navbar wallet pill; full-width sheet on phones.
 */
export function WalletPopover({ pm, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const faucetBusy = !!pm.busy["faucet"];
  const anyBusy = Object.keys(pm.busy).length > 0;
  const addr = pm.burnerAddress;

  // move focus into the dialog on open; Escape closes and hands focus back to the
  // navbar pill that opened it. Outside clicks close without stealing focus.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      document.querySelector<HTMLButtonElement>("[data-wallet-pill]")?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || ref.current?.contains(t)) return;
      if ((t as Element).closest?.("[data-wallet-pill]")) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(true);
    } catch {
      setStatus({ kind: "err", text: "Couldn't copy. Select the address on Solscan instead." });
    }
  };

  const fund = async () => {
    setStatus(null);
    const r = await pm.requestFunds();
    if (r.ok) setStatus({ kind: "ok", text: "Funded with 1,000 mUSDC of devnet play money (plus SOL for fees when needed)." });
    else if (r.reason !== "busy") setStatus({ kind: "err", text: r.message });
  };

  const reset = async () => {
    setConfirmReset(false);
    setStatus(null);
    const r = await pm.resetBurner();
    if (r.ok) setStatus({ kind: "ok", text: "New burner ready. Fund it to start trading." });
  };

  const balanceText = (v: string) => (pm.balancesLoaded ? v : "--");

  return (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby="wallet-popover-title"
      className="fixed inset-x-4 top-[68px] z-50 animate-fade-in rounded-[14px] border border-line-strong bg-raised p-4 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[340px]"
    >
      <div className="flex items-center justify-between">
        <h2 ref={headingRef} tabIndex={-1} id="wallet-popover-title" className="rounded-md font-semibold">
          Burner wallet
        </h2>
        <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-medium tracking-wide text-fg-faint">
          SOLANA DEVNET
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2">
        <div className="well px-3 py-2">
          <dt className="text-[12px] text-fg-faint">Play dollars</dt>
          <dd className="num mt-0.5 text-[17px] text-fg">
            ${balanceText(fmtUsdc(pm.balances.usdc))}
            <span className="ml-1 font-sans text-[11px] text-fg-faint">mUSDC</span>
          </dd>
        </div>
        <div className="well px-3 py-2">
          <dt className="text-[12px] text-fg-faint">Fee balance</dt>
          <dd className="num mt-0.5 text-[17px] text-fg">
            {balanceText(pm.balances.sol.toFixed(3))}
            <span className="ml-1 font-sans text-[11px] text-fg-faint">SOL</span>
          </dd>
        </div>
      </dl>

      <div className="mt-3 flex items-center gap-2 text-[13px]">
        <span className="text-fg-faint">Address</span>
        <a
          href={solscanAcct(addr)}
          target="_blank"
          rel="noopener noreferrer"
          className="num inline-flex items-center gap-1 text-accent-hi hover:underline"
          title={addr}
        >
          {shortAddr(addr, 6, 4)}
          <ExternalLink size={12} aria-hidden />
        </a>
        <button
          type="button"
          onClick={copy}
          className="ml-auto inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[12px] text-fg-muted hover:border-line-strong hover:text-fg"
          aria-label="Copy wallet address"
        >
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <button
        type="button"
        onClick={fund}
        disabled={faucetBusy}
        className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-[10px] bg-accent px-4 py-2.5 text-[14px] font-semibold text-ground transition-colors hover:bg-accent-hi disabled:cursor-wait disabled:opacity-70"
      >
        {faucetBusy ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : <Droplets size={16} aria-hidden />}
        {faucetBusy ? "Requesting from devnet faucet…" : pm.isFunded ? "Refill" : "Get $1,000 Free"}
      </button>

      <p aria-live="polite" className="mt-2 min-h-[18px] text-[12.5px] leading-snug">
        {status ? (
          <span className={status.kind === "ok" ? "text-fg-muted" : "text-warn"}>{status.text}</span>
        ) : (
          <span className="text-fg-faint">Free devnet test tokens (1,000 mUSDC + a little SOL for fees). No cash value.</span>
        )}
      </p>

      <div className="mt-3 border-t border-line pt-3">
        {confirmReset ? (
          <div className="text-[12.5px]">
            <p className="text-fg-muted">
              Replace this wallet? Its key is deleted from this browser, so any devnet balance on it can't be recovered here.
            </p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={reset}
                disabled={anyBusy}
                className="rounded-md border border-warn/50 px-3 py-1.5 text-[12.5px] font-medium text-warn hover:bg-warn/10 disabled:opacity-50"
              >
                Yes, new burner
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-md border border-line px-3 py-1.5 text-[12.5px] text-fg-muted hover:border-line-strong"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            disabled={anyBusy}
            className="inline-flex items-center gap-1.5 text-[12.5px] text-fg-faint hover:text-fg disabled:opacity-50"
          >
            <KeyRound size={13} aria-hidden />
            New burner
          </button>
        )}
        <p className="mt-2 text-[11.5px] leading-snug text-fg-faint">
          The key lives only in this browser's storage. Use it for devnet play money only.
        </p>
      </div>
    </div>
  );
}
