import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import type { AgentAction, LoadedMarket, UserTxRecord } from "../lib/types";
import { calcAgentUsdcVolume, fmtUsd, fmtUsdc, solscanAcct, solscanTx } from "../lib/format";
import { marketQuestion, ORIGIN_LABEL, utcTime } from "../lib/marketView";
import { marketStrike } from "../lib/solana";
import { ClaimActions, settledHoldings } from "./ClaimActions";
import { ProofLink, ShowMoreButton } from "./ListParts";

const PAGE = 6;

/** A browser trade in the agent-log row shape, so volume and counts go through the same helpers. */
export function userTxAsAction(t: UserTxRecord): AgentAction {
  return {
    ts: t.ts,
    type: t.type,
    market: t.marketPda,
    direction: t.direction,
    amountIn: t.amountIn,
    expectedOut: t.expectedOut,
    detail: t.detail,
    sig: t.sig,
  };
}

export function settledMarketsOf(pm: PmAmmState): LoadedMarket[] {
  return pm.markets.filter((m) => m.acct.resolved).sort((a, b) => b.acct.endTs.toNumber() - a.acct.endTs.toNumber());
}

/** Resolved bot and sandbox markets, newest first. */
export function SettledMarkets({ pm, onInspectMarket }: { pm: PmAmmState; onInspectMarket: (marketKey: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  const settled = useMemo(() => settledMarketsOf(pm), [pm]);
  const allActions = useMemo(() => [...pm.agentLog.actions, ...pm.userTxs.map(userTxAsAction)], [pm.agentLog.actions, pm.userTxs]);

  if (pm.initialLoading) {
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <span className="skeleton block h-56" />
        <span className="skeleton block h-56" />
      </div>
    );
  }
  if (settled.length === 0) {
    return (
      <p className="well px-4 py-6 text-center text-[14px] text-fg-muted">
        No settled markets yet. Markets show up here once the bot or you settle them at expiry.
      </p>
    );
  }

  return (
    <div className="min-w-0">
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {settled.slice(0, shown).map((m) => (
          <SettledCard key={m.key} pm={pm} market={m} actions={allActions} onInspectMarket={onInspectMarket} />
        ))}
      </ul>
      <ShowMoreButton shown={shown} total={settled.length} page={PAGE} onMore={() => setShown((n) => n + PAGE)} />
    </div>
  );
}

function SettledCard({
  pm,
  market: m,
  actions,
  onInspectMarket,
}: {
  pm: PmAmmState;
  market: LoadedMarket;
  actions: AgentAction[];
  onInspectMarket: (k: string) => void;
}) {
  const { winner, winHeld } = settledHoldings(pm, m);
  const strike = marketStrike(m);
  const settleSpot = m.rec?.resolved?.spot;
  const volume = calcAgentUsdcVolume(actions, m.key);
  let swaps = 0;
  let blocks = 0;
  for (const a of actions) {
    if (a.market !== m.key) continue;
    if (a.type === "swap") swaps++;
    else if (a.type === "skip" && typeof a.cage === "string" && a.cage) blocks++;
  }
  const seed = m.rec?.seedUsdc ?? 100;
  const createSig = m.rec?.createSig;
  const settleSig = m.rec?.resolved?.sig;

  return (
    <li className="card flex min-w-0 flex-col px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] text-fg-faint">
            {ORIGIN_LABEL[m.origin]} · closed {utcTime(m.acct.endTs.toNumber())}
          </p>
          <h3 className="mt-1 text-[14.5px] font-medium leading-6 text-fg">{marketQuestion(m)}</h3>
        </div>
        {winner && (
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${
              winner === "yes" ? "border-yes/40 bg-yes/10 text-yes" : "border-no/40 bg-no/10 text-no"
            }`}
          >
            {winner === "yes" ? "YES Won" : "NO Won"}
          </span>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px]">
        <div className="col-span-2">
          <dt className="text-[12px] text-fg-faint">SOL at settlement vs target</dt>
          <dd className="num text-fg">
            {typeof settleSpot === "number" ? fmtUsd(settleSpot) : "--"} <span className="text-fg-faint">vs</span> {fmtUsd(strike)}
          </dd>
        </div>
        <div>
          <dt className="text-[12px] text-fg-faint">Traded volume (USDC)</dt>
          <dd className="num text-fg">{swaps === 0 ? "No trades" : `$${fmtUsdc(volume)}`}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-fg-faint">Pool seed</dt>
          <dd className="num text-fg">${seed.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-fg-faint">Swaps</dt>
          <dd className="num text-fg">{swaps}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-fg-faint">Safety blocks</dt>
          <dd className="num text-fg">{blocks}</dd>
        </div>
      </dl>

      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
        <ProofLink href={solscanAcct(m.key)}>Market account</ProofLink>
        {createSig && <ProofLink href={solscanTx(createSig)}>Open tx</ProofLink>}
        {settleSig && <ProofLink href={solscanTx(settleSig)}>Settle tx</ProofLink>}
      </p>

      {winHeld > 0 && (
        <p className="mt-3 text-[13px] text-fg-muted">
          You hold <span className="num text-fg">${fmtUsdc(winHeld)}</span> of winning {winner?.toUpperCase()} shares.
        </p>
      )}
      <div className="mt-3 empty:hidden">
        <ClaimActions pm={pm} market={m} compact />
      </div>

      <button
        type="button"
        onClick={() => onInspectMarket(m.key)}
        className="mt-auto inline-flex min-h-10 items-center gap-1.5 self-start pt-3 text-[13px] font-medium text-accent-hi hover:underline"
      >
        Inspect in Activity Log <ArrowRight aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  );
}

