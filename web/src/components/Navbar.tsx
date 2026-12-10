import { useCallback, useState } from "react";
import { Wallet } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import { DESK_URL, GENESIS_URL, GITHUB_URL, HYDRA_SITE_URL } from "../lib/solana";
import { fmtUsd, fmtUsdc } from "../lib/format";
import { useTickFlash } from "../hooks/useTickFlash";
import { WalletPopover } from "./WalletPopover";

export function Navbar({ pm, live }: { pm: PmAmmState; live: boolean }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  // LIVE only when a race or market is actually open; otherwise say what the feed is doing.
  const status =
    pm.syncStatus === "error"
      ? { text: "RPC error", tone: "text-warn" }
      : pm.syncStatus === "syncing"
        ? { text: "Syncing", tone: "text-accent-hi" }
        : live
          ? { text: "Live", tone: "text-yes" }
          : { text: "Idle", tone: "text-fg-faint" };
  const statusTitle =
    pm.syncStatus === "error"
      ? `Devnet RPC error: ${pm.syncError ?? "unknown"}. Retrying every 20 s.`
      : pm.syncStatus === "syncing"
        ? "Loading markets from Solana devnet…"
        : live
          ? "A race or market is open right now"
          : "Synced with Solana devnet; no race or market is open right now";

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
    <header className={`n-hdr pm-hdr ${menu ? "is-open" : ""}`}>
      <div className="n-wrap n-hdr__in">
        <a className="n-brand" href={HYDRA_SITE_URL} aria-label="HYDRA home, hydraswarm.si">
          <img src="./brand/crest-mark-96.png" width={30} height={30} alt="" />
          <span>HYDRA</span>
        </a>
        <nav className="n-nav" id="site-nav" aria-label="Site">
          <a href={DESK_URL}>Desk</a>
          <a href={GENESIS_URL}>Genesis</a>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
            GitHub ↗
          </a>
        </nav>
        <div className="pm-hdr__tools">
          <span
            className={`num hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px] text-fg-muted lg:inline-flex ${spotFlash}`}
            title="Live SOL/USD from Jupiter Price API"
          >
            <span className="font-sans text-fg-faint">SOL</span>
            {fmtUsd(pm.spot)}
          </span>
          <span className="pm-net" title={statusTitle} role="status">
            <i aria-hidden />
            Devnet
            <span className="pm-net__long">&nbsp;· test mUSDC</span>
            <span className={`ml-1 ${status.tone}`}>· {status.text}</span>
          </span>
          <div className="relative">
            <button
              type="button"
              data-wallet-pill
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-haspopup="dialog"
              className={`pm-wallet ${unfunded ? "is-preview" : ""}`}
            >
              <Wallet aria-hidden />
              <b className={pm.isFunded ? "num" : ""}>{walletLabel}</b>
            </button>
            {open && <WalletPopover pm={pm} onClose={close} />}
          </div>
        </div>
        <button
          className="n-burger"
          type="button"
          aria-label="Menu"
          aria-expanded={menu}
          aria-controls="site-nav"
          onClick={() => setMenu((m) => !m)}
        >
          <span />
        </button>
      </div>
    </header>
  );
}
