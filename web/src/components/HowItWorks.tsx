import { useId, useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";

const STEPS = [
  {
    n: "01",
    title: "Bot Opens Hourly Bets",
    body: "The HYDRA bot opens a fresh market on devnet: “Will SOL finish above a target price at a set UTC time?”. It seeds the pool with mock USDC and sets the opening odds from the live Jupiter SOL price.",
  },
  {
    n: "02",
    title: "Smart Odds + Hard Safety Cage",
    body: "The bot compares the pool’s odds with its own fair value and trades only when the gap is real. A hard cage checks every trade first: $10 max per trade, $30 max open per market, odds kept between 2% and 98%, and no trading in the final 60 seconds.",
  },
  {
    n: "03",
    title: "Instant Settlement & Public Proof",
    body: "At expiry the bot reads SOL again and settles the market on-chain. Winners claim their payout in mock USDC. Every trade, skip and settlement is in the public log with a Solscan link.",
  },
];

/** Three-step explainer plus the "why pm-AMM" disclosure. */
export function HowItWorks() {
  const [open, setOpen] = useState(false);
  const regionId = useId();

  return (
    <div className="min-w-0">
      <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {STEPS.map((s) => (
          <li key={s.n} className="card px-4 py-4">
            <p className="num text-[12px] text-accent-hi">{s.n}</p>
            <h3 className="mt-1 text-[15px] font-semibold text-fg">{s.title}</h3>
            <p className="mt-2 text-[13.5px] leading-6 text-fg-muted">{s.body}</p>
          </li>
        ))}
      </ol>

      <div className="well mt-4">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={regionId}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-[10px] px-4 py-3 text-left text-[14px] font-medium text-fg hover:bg-raised"
        >
          <span>Under the hood: Why Paradigm’s pm-AMM?</span>
          <ChevronDown
            aria-hidden="true"
            className={`size-4 shrink-0 text-fg-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          />
        </button>
        <div
          id={regionId}
          role="region"
          aria-label="Why Paradigm’s pm-AMM"
          className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
          inert={!open}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-3 px-4 pb-4 text-[13.5px] leading-6 text-fg-muted">
              <p>
                A normal AMM (constant product, CPMM) or an LMSR market maker keeps the same depth for the whole life of a market. For a
                bet that expires, that is wrong: near expiry the answer is almost known, so a fixed-depth pool lets informed traders drain
                the liquidity providers.
              </p>
              <p>
                Paradigm’s pm-AMM shrinks the pool on a schedule. Its depth is{" "}
                <span className="num rounded-[6px] bg-raised px-1.5 py-0.5 text-fg">L_eff = L₀·√(T−t)</span>, so it falls toward zero as
                the time left (T−t) runs out. The YES price is{" "}
                <span className="num rounded-[6px] bg-raised px-1.5 py-0.5 text-fg">Φ((y−x)/L_eff)</span>, where x and y are the pool’s
                YES and NO reserves and Φ is the normal distribution. As L_eff shrinks, the same trade moves the odds more, and the price
                converges smoothly to 0 or 1.
              </p>
              <p>
                That keeps liquidity providers’ expected loss even over time instead of piling up at the end. The “How Liquidity Shrinks”
                and “3D Pool Surface” charts above show this curve live.
              </p>
              <p className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
                <a
                  href="https://www.paradigm.xyz/2024/11/pm-amm"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-accent-hi hover:underline"
                >
                  Paradigm paper <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
                <a
                  href="https://predict-pm-amm.dev"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-accent-hi hover:underline"
                >
                  predict-pm-amm.dev <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
