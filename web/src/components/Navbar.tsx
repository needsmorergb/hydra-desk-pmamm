import { useCallback, useState } from "react";
import { Wallet } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import { DESK_URL, GITHUB_URL } from "../lib/solana";
import { fmtUsd, fmtUsdc } from "../lib/format";
import { BrandMark } from "./BrandMark";
import { WalletPopover } from "./WalletPopover";

const STATUS_STYLE = {
  live: { dot: "bg-accent", text: "LIVE" },
  syncing: { dot: "bg-accent-hi animate-pulse-soft", text: "SYNCING" },
  error: { dot: "bg-warn", text: "ERROR" },
} as const;

export function Navbar({ pm }: { pm: PmAmmState }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const st = STATUS_STYLE[pm.syncStatus];
  const statusTitle =
    pm.syncStatus === "error"
      ? `Devnet RPC error: ${pm.syncError ?? "unknown"}. Retrying every 20 s.`
      : pm.syncStatus === "syncing"
        ? "Loading markets from Solana devnet…"
        : "Synced with Solana devnet";

  const walletLabel = !pm.balancesLoaded ? "Wallet" : pm.isFunded ? `$${fmtUsdc(pm.balances.usdc, 0)}` : "Get $1,000";

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-line bg-ground/75 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-6xl items-center gap-2 px-4 sm:gap-3">
        <a href="#main-content" className="flex shrink-0 items-center gap-2" aria-label="HYDRA pm-AMM, top of page">
          <BrandMark size={26} />
          <span className="hidden text-[14.5px] font-semibold tracking-tight sm:inline">
            HYDRA <span className="text-fg-faint">/</span> <span className="text-accent-hi">pm-AMM</span>
          </span>
        </a>

        <span
          className="num hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px] text-fg-muted md:inline-flex"
          title="Live SOL/USD from Jupiter Price API"
        >
          <span className="font-sans text-fg-faint">SOL</span>
          {fmtUsd(pm.spot)}
        </span>

        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2 py-1 text-[11px] font-medium tracking-wide text-fg-muted sm:px-2.5"
          title={statusTitle}
          role="status"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} aria-hidden />
          <span className="hidden sm:inline">DEVNET · {st.text}</span>
          <span className="sr-only sm:hidden">Devnet {st.text.toLowerCase()}</span>
        </span>

        <nav className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3" aria-label="Site">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="whitespace-nowrap text-[12.5px] text-fg-muted hover:text-fg sm:text-[13px]"
          >
            GitHub ↗
          </a>
          <a
            href={DESK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="whitespace-nowrap text-[12.5px] text-fg-muted hover:text-fg sm:text-[13px]"
          >
            HYDRA Desk ↗
          </a>

          <div className="relative">
            <button
              type="button"
              data-wallet-pill
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-haspopup="dialog"
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                open ? "border-accent/60 bg-accent/10 text-fg" : "border-line-strong text-fg-muted hover:border-accent/50 hover:text-fg"
              }`}
            >
              <Wallet size={14} aria-hidden className="text-accent-hi" />
              <span className={pm.isFunded ? "num" : ""}>{walletLabel}</span>
            </button>
            {open && <WalletPopover pm={pm} onClose={close} />}
          </div>
        </nav>
      </div>
    </header>
  );
}
