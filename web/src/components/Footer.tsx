import { ArrowUpRight, ExternalLink, ShieldCheck } from "lucide-react";
import { DESK_URL, GITHUB_URL, PROGRAM_ID, USDC } from "../lib/solana";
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

export function Footer() {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">HYDRA Desk</h2>
            <p className="mt-1 max-w-[60ch] text-[14px] text-fg-muted">
              This page is a standalone open-source experiment, separate from the private HYDRA Desk product. Read or fork
              the code on GitHub.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={DESK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-4 py-2 text-[14px] font-semibold text-ground hover:bg-accent-hi"
            >
              Visit HYDRA Desk <ArrowUpRight size={15} aria-hidden />
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-line-strong px-4 py-2 text-[14px] font-medium text-fg-muted hover:text-fg"
            >
              Source on GitHub (MIT) <ArrowUpRight size={15} aria-hidden />
            </a>
          </div>
        </div>

        <section aria-labelledby="limits-title" className="mt-10">
          <h2 id="limits-title" className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={18} aria-hidden className="text-accent" />
            Transparent Limits &amp; Devnet Proof
          </h2>

          <div className="mt-4 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
            <ul className="space-y-3 text-[14px] leading-relaxed text-fg-muted">
              <li>
                <strong className="font-semibold text-fg">Devnet test money only.</strong> Everything here runs on Solana
                devnet. The mUSDC and SOL on this page are free test tokens with no cash value, and nothing can be
                withdrawn as real money.
              </li>
              <li>
                <strong className="font-semibold text-fg">Resolved by a wallet, priced by Jupiter.</strong> Each market is
                settled by the wallet that created it (the bot for its markets, your burner for your sandbox markets),
                using the live SOL price from the Jupiter Price API at that moment. There is no decentralized oracle: you
                are trusting that wallet to report the price honestly. Every resolve transaction is on-chain to check.
              </li>
              <li>
                <strong className="font-semibold text-fg">Self-seeded history.</strong> The bot funds the starting
                liquidity of every market it opens and is also the main trader in them. Most of the history and volume
                you see is the bot trading against its own pool, not outside demand.
              </li>
              <li>
                <strong className="font-semibold text-fg">A baseline, not an edge.</strong> The bot's fair price is a
                plain textbook model (lognormal, fixed 70% annual volatility). It isn't a proven trading edge, and its
                results here are not evidence of one.
              </li>
              <li>
                <strong className="font-semibold text-fg">Standalone MIT experiment.</strong> This page and its bot are
                open source under the MIT license and share no code with HYDRA's private trading system.
              </li>
            </ul>

            <div className="space-y-2.5">
              <AddressRow label="pm-AMM program (devnet)" addr={PROGRAM} />
              <AddressRow label="mUSDC mint (devnet test token)" addr={MUSDC_MINT} />
            </div>
          </div>
        </section>

        <p className="mt-10 text-[12px] text-fg-faint">
          HYDRA / pm-AMM · Solana devnet experiment · MIT licensed · Not financial advice.
        </p>
      </div>
    </footer>
  );
}
