import { ArrowRight, ArrowUpRight, ExternalLink, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import {
  DEMO_PLAY_URL,
  DESK_URL,
  GENESIS_URL,
  GITHUB_URL,
  HYDRA_SITE_URL,
  PRIVACY_URL,
  PROGRAM_ID,
  TERMS_URL,
  USDC,
  X_HANDLE,
  X_URL,
} from "../lib/solana";
import { solscanAcct } from "../lib/format";

const MUSDC_MINT = USDC.toBase58();
const PROGRAM = PROGRAM_ID.toBase58();

function AddressRow({ label, addr }: { label: string; addr: string }) {
  return (
    <div className="well px-3 py-2.5">
      <div className="text-[12px] text-fg-faint">{label}</div>
      <a
        href={solscanAcct(addr)}
        target="_blank"
        rel="noopener noreferrer"
        className="num mt-0.5 inline-flex max-w-full items-center gap-1 break-all text-[12.5px] text-accent-hi hover:underline"
      >
        <span className="break-all">{addr}</span>
        <ExternalLink size={12} aria-hidden className="shrink-0" />
      </a>
    </div>
  );
}

const PRIMARY_BTN =
  "inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-accent px-4 text-[14px] font-semibold text-ground hover:bg-accent-hi";
const SECONDARY_BTN =
  "inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-line-strong px-4 text-[14px] font-medium text-fg-muted hover:border-accent/50 hover:text-fg";

function LimitBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="well px-4 py-3.5">
      <h3 className="text-[14.5px] font-semibold text-fg">{title}</h3>
      <p className="mt-1.5 text-[13.5px] leading-relaxed text-fg-muted">{children}</p>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto max-w-[1280px] px-4 py-10">
        <div className="card flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <BrandMark size={44} alt="" className="mt-0.5" />
            <div>
              <h2 className="font-semibold">HYDRA Desk</h2>
              <p className="mt-1 max-w-[58ch] text-[14px] text-fg-muted">
                Hydra is an autonomous Solana trading swarm: scouts find coins, one trader decides, and a hard risk cage
                gates every entry. This devnet page is a standalone open-source experiment beside it.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 lg:max-w-[470px] lg:justify-end">
            <a href={HYDRA_SITE_URL} className={PRIMARY_BTN}>
              Explore Hydra Swarm <ArrowRight size={15} aria-hidden />
            </a>
            <a href={DESK_URL} className={SECONDARY_BTN}>
              Open HYDRA Desk
            </a>
            <a href={DEMO_PLAY_URL} className={SECONDARY_BTN}>
              Watch Demo
            </a>
            <a href={GENESIS_URL} className={SECONDARY_BTN}>
              Join Genesis
            </a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={SECONDARY_BTN}>
              Source on GitHub (MIT) <ArrowUpRight size={15} aria-hidden />
            </a>
          </div>
        </div>

        <section aria-labelledby="limits-title" className="mt-10">
          <h2 id="limits-title" className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={18} aria-hidden className="text-accent" />
            Transparent Limits &amp; Devnet Proof
          </h2>

          <div className="mt-4 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
            <div className="grid gap-3">
              <LimitBlock title="Shared Devnet Sandbox">
                Everything here runs on Solana devnet only. The mUSDC and SOL on this page are free test tokens with zero
                cash value; nothing can be withdrawn as real money. This devnet web app and its SOL bot are standalone MIT
                open source and share no trading code with Hydra&apos;s private hosted engine.
              </LimitBlock>
              <LimitBlock title="Hourly 5-Token Scout Race">
                Five liquid scout picks are published through Hydra&apos;s read-only race API. Start and finish prices are
                5-minute CoinGecko Onchain TWAPs (with an on-chain pool fallback when CoinGecko has no price), and the race
                resolves atomically on-chain. Hydra never trades this race.
              </LimitBlock>
              <LimitBlock title="SOL Price Agent &amp; Sandbox">
                Short-dated SOL YES/NO markets are created and resolved by the standalone MIT devnet bot against the
                Jupiter SOL spot price (your own sandbox markets are resolved by your burner). There is no decentralized
                oracle: every resolve tx is on-chain to check. The bot prices with a plain lognormal model at a fixed 70%
                annual volatility, a baseline rather than a proven edge, and it seeds and trades its own pools here.
              </LimitBlock>
            </div>

            <div className="space-y-2.5">
              <AddressRow label="pm-AMM program (devnet)" addr={PROGRAM} />
              <AddressRow label="mUSDC mint (devnet test token)" addr={MUSDC_MINT} />
            </div>
          </div>
        </section>

        <div className="mt-10 flex flex-col gap-3 border-t border-line pt-5 text-[12.5px] text-fg-faint sm:flex-row sm:items-center sm:justify-between">
          <p>HYDRA / pm-AMM · Solana devnet experiment · MIT licensed · Not financial advice.</p>
          <nav aria-label="Legal and social" className="flex flex-wrap gap-x-4 gap-y-1">
            <a href={HYDRA_SITE_URL} className="inline-flex min-h-8 items-center hover:text-fg">
              hydraswarm.si
            </a>
            <a href={PRIVACY_URL} className="inline-flex min-h-8 items-center hover:text-fg">
              Privacy
            </a>
            <a href={TERMS_URL} className="inline-flex min-h-8 items-center hover:text-fg">
              Terms
            </a>
            <a
              href={X_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center hover:text-fg"
            >
              {X_HANDLE} ↗
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
