import { useCallback, useState } from "react";
import { Wallet } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import { DESK_URL, GENESIS_URL, GITHUB_URL, HYDRA_SITE_URL } from "../lib/solana";
import { fmtUsd, fmtUsdc } from "../lib/format";
import { BrandMark } from "./BrandMark";
import { useTickFlash } from "../hooks/useTickFlash";
import { WalletPopover } from "./WalletPopover";

const STATUS_STYLE = {
  live: { dot: "bg-yes text-yes hx-beacon", text: "LIVE" },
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

  // round to the displayed precision so sub-cent jitter never flashes
  const spotFlash = useTickFlash(pm.spot == null ? null : Math.round(pm.spot * 100) / 100);
  const unfunded = pm.balancesLoaded && !pm.isFunded;
  const walletLabel = !pm.balancesLoaded ? (
    "Wallet"
  ) : pm.isFunded ? (
    `$${fmtUsdc(pm.balances.usdc, 0)}`
  ) : (
    <>
      <span className="min-[390px]:hidden">$1k Free</span>
      <span className="hidden min-[390px]:inline">Free $1,000</span>
    </>
  );

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-line bg-ground/75 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-6xl items-center gap-2 px-4 sm:gap-3">
        <div className="flex shrink-0 items-center gap-2">
          <a
            href={HYDRA_SITE_URL}
            className="flex min-h-10 items-center gap-2 rounded-md"
            aria-label="HYDRA home, hydraswarm.si"
          >
            <span className="hx-crest-glint drop-shadow-[0_0_10px_rgba(75,161,228,0.5)]">
              <BrandMark size={26} alt="" />
            </span>
            <span className="font-mono text-[15px] font-semibold tracking-[0.24em] text-fg">HYDRA</span>
          </a>
          <a
            href="#main-content"
            className="hidden min-h-10 items-center whitespace-nowrap rounded-md text-[13px] text-fg-faint hover:text-fg-muted min-[420px]:inline-flex"
            aria-label="pm-AMM, jump to main content"
          >
            <span aria-hidden className="mr-1.5 text-line-strong">/</span>pm-AMM
          </a>
        </div>

        <span
          className={`num hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px] text-fg-muted md:inline-flex ${spotFlash}`}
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
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}`} aria-hidden />
          <span className="sm:hidden" aria-hidden>
            DEVNET
          </span>
          <span className="hidden sm:inline">DEVNET · {st.text}</span>
          <span className="sr-only sm:hidden">Devnet {st.text.toLowerCase()}</span>
        </span>

        <nav className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3" aria-label="Site">
          <a
            href={DESK_URL}
            className="inline-flex min-h-10 items-center whitespace-nowrap text-[12.5px] text-fg-muted hover:text-fg sm:text-[13px]"
          >
            Live Desk
          </a>
          <a
            href={GENESIS_URL}
            className="hidden min-h-10 items-center sm:inline-flex"
          >
            <span className="whitespace-nowrap rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-[12.5px] font-medium text-accent-hi hover:border-accent/70 hover:text-fg sm:text-[13px]">
              Join Genesis
            </span>
          </a>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden min-h-10 items-center whitespace-nowrap text-[12.5px] text-fg-muted hover:text-fg min-[480px]:inline-flex sm:text-[13px]"
          >
            GitHub ↗
          </a>

          <div className="relative">
            <button
              type="button"
              data-wallet-pill
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-haspopup="dialog"
              className={`hx-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1.5 text-[12.5px] font-medium ${
                open
                  ? "border-accent/60 bg-accent/10 text-fg"
                  : unfunded
                    ? "border-accent/55 bg-accent/15 text-accent-hi shadow-[0_0_18px_-4px_rgba(75,161,228,0.7)] hover:text-fg"
                    : "border-line-strong text-fg-muted hover:border-accent/50 hover:text-fg"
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
