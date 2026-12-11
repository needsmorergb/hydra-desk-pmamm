import { DEMO_PLAY_URL, DESK_URL, HYDRA_SITE_URL } from "../lib/solana";

const CHIPS = ["24/7 Autonomous Swarm", "Deterministic Risk Cage", "Live Paper Perps & Predictions"];

/** Discovery card under both views: what trades behind the scouts that feed this arena. */
export function HydraTeaser() {
  return (
    <section className="mx-auto max-w-[1280px] px-4 pb-10 pt-2" aria-labelledby="hydra-teaser-title">
      <div className="card-arena hx-hero-stage">
        <picture>
          <source media="(min-width: 768px)" srcSet="./brand/feature-risk-1600.webp" />
          <img
            src="./brand/feature-risk-800.webp"
            alt=""
            aria-hidden
            loading="lazy"
            decoding="async"
            width={800}
            height={600}
            className="pointer-events-none absolute inset-x-0 top-0 h-[230px] w-full object-cover object-[30%_25%] md:inset-y-0 md:left-auto md:right-0 md:h-full md:w-[62%] md:object-[35%_30%]"
          />
        </picture>
        <div aria-hidden className="hx-aurora-a" />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(6,8,16,0)_0px,rgba(6,8,16,0.35)_120px,#060810_230px)] md:bg-[linear-gradient(90deg,#060810_0%,#060810_40%,rgba(6,8,16,0.7)_58%,rgba(6,8,16,0.1)_100%)]"
        />

        <div className="relative z-[2] px-5 pb-6 pt-[190px] md:max-w-[58%] md:px-8 md:py-10">
          <p className="font-mono text-[11px] font-semibold tracking-[0.2em] text-accent-hi">
            POWERED BY HYDRA&apos;S 24/7 SCOUT SWARM
          </p>
          <h2 id="hydra-teaser-title" className="mt-2 text-[24px] font-bold leading-tight md:text-[30px]">
            Want to see what trades behind these scouts?
          </h2>
          <p className="mt-3 text-[14.5px] leading-relaxed text-fg-muted">
            This free devnet arena is fed by Hydra&apos;s live discovery scouts. Inside the hosted Hydra platform,
            HYDRA — an autonomous Hermes-powered trader — trades Solana memecoins, new launches, and Tokenized Stocks
            24/7 behind a deterministic risk cage.
          </p>
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="What Hydra runs">
            {CHIPS.map((c) => (
              <li
                key={c}
                className="rounded-full border border-accent/35 bg-accent/10 px-3 py-1 text-[12px] font-medium text-accent-hi"
              >
                {c}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
            <a
              href={HYDRA_SITE_URL}
              className="btn-electric hx-shimmer-cta hx-press inline-flex min-h-11 items-center justify-center rounded-[10px] px-5 text-[14.5px]"
            >
              Explore Hydra Swarm →
            </a>
            <a
              href={DEMO_PLAY_URL}
              className="hx-press inline-flex min-h-11 items-center justify-center rounded-[10px] border border-line-strong bg-raised/60 px-5 text-[14px] font-semibold text-fg hover:border-accent/50"
            >
              Watch 44s Demo ▶
            </a>
            <a
              href={DESK_URL}
              className="hx-press inline-flex min-h-11 items-center justify-center rounded-[10px] px-4 text-[14px] font-medium text-accent-hi hover:text-fg"
            >
              Live HYDRA Desk →
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
