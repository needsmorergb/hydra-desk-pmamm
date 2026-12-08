import { useId, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import type { Quote } from "../../../shared/pmamm";
import { MIN_SOL_FOR_TX, MIN_TRADE_RAW, type PmAmmState } from "../hooks/usePmAmm";
import type { LoadedMarket } from "../lib/types";
import { fmtPct, fmtShares, fmtUsdc, formatSignedPct } from "../lib/format";
import {
  directionOf,
  fmtDollars,
  marketShareUrl,
  parseRawAmount,
  pushesYesUp,
  rawToInput,
  type MarketView,
} from "../lib/marketView";

export type TicketMode = "buy" | "sell";
export type TicketSide = "yes" | "no";

export interface TicketState {
  mode: TicketMode;
  side: TicketSide;
  buyRaw: number;
  buyText: string;
  sellRaw: number;
  sellText: string;
}

export const FREE_PLAY_RAW = 1_000_000_000; // $1,000 from the faucet
const BUY_CHIPS = [1, 5, 10, 25];
const SELL_CHIPS = [25, 50, 100];

export interface OrderTicketProps {
  pm: PmAmmState;
  market: LoadedMarket;
  view: MarketView;
  ticket: TicketState;
  onChange: (patch: Partial<TicketState>) => void;
  /** live quote for the ticket's direction and amount (null when not priceable) */
  quote: Quote | null;
}

type Note = { tone: "error" | "hint" | "warn"; text: ReactNode };

const tap = "min-h-10 rounded-[8px] transition-colors";

export function OrderTicket({ pm, market, view, ticket, onChange, quote }: OrderTicketProps) {
  const { state } = view;
  const key = market.key;

  return (
    <section id="order-ticket" aria-labelledby="ticket-title" className="card w-full min-w-0 px-4 py-4 sm:px-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="ticket-title" className="text-[16px]">
          Place a bet
        </h3>
        <span className="text-[11.5px] text-fg-faint">Free play money · Solana devnet</span>
      </div>
      {state.resolved ? (
        <SettledPanel pm={pm} market={market} />
      ) : state.expired ? (
        <ExpiredPanel pm={pm} market={market} />
      ) : (
        <TradePanel pm={pm} market={market} view={view} ticket={ticket} onChange={onChange} quote={quote} key={key} />
      )}
    </section>
  );
}

function TradePanel({ pm, market, view, ticket, onChange, quote }: OrderTicketProps) {
  const inputId = useId();
  const noteId = useId();
  const { state, fair } = view;
  const key = market.key;
  const { mode, side } = ticket;
  const isBuy = mode === "buy";
  const direction = directionOf(mode, side);
  const amountRaw = isBuy ? ticket.buyRaw : ticket.sellRaw;
  const sideLabel = side.toUpperCase();
  const yes = state.price;
  const sidePrice = side === "yes" ? yes : 1 - yes;

  const tracked = pm.balancesLoaded && Object.prototype.hasOwnProperty.call(pm.balances.tok, `${key}:yes`);
  const held = pm.balances.tok[`${key}:${side}`] ?? 0;
  const funded = pm.isFunded;
  const balance = pm.balances.usdc;

  const faucetBusy = !!pm.busy["faucet"];
  const tradeBusy = !!pm.busy[`trade:${key}`];
  const busy = tradeBusy || (isBuy && !funded && faucetBusy);
  const busyLabel = faucetBusy ? "Claiming $1,000 play money…" : "Confirming on Solana devnet…";

  // ---- validation (always visible, never hidden behind the button) ----
  const notes: Note[] = [];
  let blocked = false;
  if (isBuy) {
    if (amountRaw <= 0) {
      blocked = true;
      notes.push({ tone: "hint", text: "Enter how much play money to bet." });
    } else if (amountRaw < MIN_TRADE_RAW) {
      blocked = true;
      notes.push({ tone: "hint", text: "Minimum bet is $1.00" });
    }
    if (pm.balancesLoaded && funded && amountRaw > balance) {
      blocked = true;
      notes.push({ tone: "error", text: `Exceeds your $${fmtUsdc(balance)} play balance` });
    }
    if (pm.balancesLoaded && !funded && amountRaw > FREE_PLAY_RAW) {
      blocked = true;
      notes.push({ tone: "error", text: "Free play money is $1,000. Enter $1,000 or less." });
    }
  } else {
    if (!tracked) {
      blocked = true;
      notes.push({
        tone: "hint",
        text: (
          <>
            Shares in outside devnet pools aren't tracked on this page.{" "}
            <a href={marketShareUrl(key)} className="text-accent-hi underline-offset-2 hover:underline">
              Open this pool's link
            </a>{" "}
            to load your {sideLabel} shares and sell them.
          </>
        ),
      });
    } else if (held <= 0) {
      blocked = true;
      notes.push({ tone: "hint", text: `No ${sideLabel} shares to sell yet — switch to Buy to open a position` });
    } else if (amountRaw <= 0) {
      blocked = true;
      notes.push({ tone: "hint", text: "Choose how many shares to sell." });
    } else if (amountRaw > held) {
      blocked = true;
      notes.push({ tone: "error", text: `You hold ${fmtShares(held)} ${sideLabel} shares. Lower the amount.` });
    }
    if (tracked && held > 0 && pm.balances.sol < MIN_SOL_FOR_TX) {
      blocked = true;
      notes.push({ tone: "error", text: "Not enough devnet SOL for the network fee. Use Refill in the wallet menu." });
    }
  }
  if (amountRaw > 0 && !quote && !blocked) {
    blocked = true;
    notes.push({ tone: "error", text: "This size can't be priced by the pool right now. Try a smaller amount." });
  }
  const after = quote?.priceAfter ?? null;
  if (quote && after !== null) {
    if (fair !== null && (pushesYesUp(direction) ? after > fair : after < fair)) {
      notes.push({ tone: "warn", text: "This size pushes odds past the bot's fair estimate" });
    }
    if (after <= 0.03 || after >= 0.97) {
      notes.push({ tone: "warn", text: "Thin liquidity near the edge — higher price impact" });
    }
  }

  // ---- quote summary ----
  const sideAfter = after === null ? null : side === "yes" ? after : 1 - after;
  const arrow = sideAfter === null ? "" : sideAfter > sidePrice ? "▲" : sideAfter < sidePrice ? "▼" : "";
  const estReturn = isBuy && quote && amountRaw > 0 ? ((quote.out - amountRaw) / amountRaw) * 100 : null;

  // ---- CTA ----
  const needsFund = isBuy && pm.balancesLoaded && !funded;
  let ctaLabel: string;
  let ctaTone: string;
  if (!pm.balancesLoaded) {
    ctaLabel = "Loading your wallet…";
    ctaTone = "bg-raised text-fg-muted";
  } else if (needsFund) {
    ctaLabel = `Get $1,000 Free & Buy ${sideLabel} (${fmtDollars(amountRaw > 0 ? amountRaw : 0)})`;
    ctaTone = "bg-accent text-ground";
  } else if (isBuy) {
    ctaLabel = `Buy ${sideLabel} for ${fmtDollars(amountRaw)}`;
    ctaTone = side === "yes" ? "bg-yes text-ground" : "bg-no text-white";
  } else {
    ctaLabel = quote
      ? `Sell ${fmtShares(amountRaw)} ${sideLabel} for ~$${fmtUsdc(quote.out)}`
      : `Sell ${sideLabel} shares`;
    ctaTone = "bg-accent text-ground";
  }
  const disabled = busy || blocked || !pm.balancesLoaded;

  const submit = async () => {
    if (disabled) return;
    const res = await pm.executeTrade({ marketPda: key, direction, amountRaw, autoFund: needsFund });
    if (res.ok && !isBuy) onChange({ sellRaw: 0, sellText: "" });
  };

  const setBuy = (raw: number) => onChange({ buyRaw: raw, buyText: rawToInput(raw) });
  const setSell = (raw: number) => onChange({ sellRaw: raw, sellText: rawToInput(raw) });
  const maxBuy = funded ? balance : FREE_PLAY_RAW;

  return (
    <div className="mt-3 space-y-3.5">
      {/* Buy | Sell */}
      <div role="group" aria-label="Order type" className="grid grid-cols-2 gap-1 rounded-[10px] border border-line bg-well p-1">
        {(["buy", "sell"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => onChange({ mode: m })}
            className={`${tap} text-[14px] font-medium ${mode === m ? "bg-raised text-fg" : "text-fg-muted hover:text-fg"}`}
          >
            {m === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>

      {/* YES | NO */}
      <div role="group" aria-label="Outcome" className="grid grid-cols-2 gap-2">
        {(["yes", "no"] as const).map((s) => {
          const active = side === s;
          const price = s === "yes" ? yes : 1 - yes;
          const accent = s === "yes" ? "var(--color-yes)" : "var(--color-no)";
          return (
            <button
              key={s}
              type="button"
              aria-pressed={active}
              onClick={() => onChange({ side: s })}
              className={`${tap} border px-3 py-2.5 text-left ${
                active ? "border-line-strong bg-raised" : "border-line bg-well hover:border-line-strong"
              }`}
              style={active ? { boxShadow: `inset 0 -2px 0 ${accent}` } : undefined}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className={`text-[14px] font-semibold ${s === "yes" ? "text-yes" : "text-no"}`}>{s.toUpperCase()}</span>
                <span className="num text-[15px] text-fg">{(price * 100).toFixed(0)}¢</span>
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-faint">
                {view.strike !== null
                  ? s === "yes"
                    ? "SOL finishes above"
                    : "SOL finishes at or below"
                  : `Pays $1 if ${s.toUpperCase()} wins`}
              </span>
            </button>
          );
        })}
      </div>

      {/* amount */}
      {isBuy ? (
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={inputId} className="text-[13px] font-medium text-fg-muted">
              Bet amount
            </label>
            <span className="num text-[12.5px] text-fg-faint">
              Balance: {pm.balancesLoaded ? `$${fmtUsdc(balance)}` : "--"}
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-5 gap-1.5">
            {BUY_CHIPS.map((d) => (
              <Chip key={d} active={ticket.buyRaw === d * 1e6} onClick={() => setBuy(d * 1e6)}>
                ${d}
              </Chip>
            ))}
            <Chip
              active={pm.balancesLoaded && ticket.buyRaw === maxBuy && maxBuy > 0}
              disabled={!pm.balancesLoaded || maxBuy <= 0}
              onClick={() => setBuy(maxBuy)}
            >
              Max
            </Chip>
          </div>
          <AmountField
            id={inputId}
            prefix="$"
            suffix="play mUSDC"
            value={ticket.buyText}
            describedBy={notes.length ? noteId : undefined}
            onChange={(t) => onChange({ buyText: t, buyRaw: parseRawAmount(t) })}
          />
        </div>
      ) : (
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={inputId} className="text-[13px] font-medium text-fg-muted">
              Shares to sell
            </label>
            <span className="num text-[12.5px] text-fg-faint">
              {tracked ? `You hold ${fmtShares(held)} ${sideLabel} shares` : "Holdings --"}
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5">
            {SELL_CHIPS.map((pct) => {
              const raw = pct === 100 ? held : Math.floor((held * pct) / 100);
              return (
                <Chip key={pct} active={held > 0 && ticket.sellRaw === raw} disabled={held <= 0} onClick={() => setSell(raw)}>
                  {pct}%
                </Chip>
              );
            })}
          </div>
          <AmountField
            id={inputId}
            suffix={`${sideLabel} shares`}
            value={ticket.sellText}
            disabled={!tracked || held <= 0}
            describedBy={notes.length ? noteId : undefined}
            onChange={(t) => onChange({ sellText: t, sellRaw: parseRawAmount(t) })}
          />
        </div>
      )}

      {/* live quote */}
      <dl className="well space-y-1.5 px-3 py-3 text-[13px]">
        {isBuy ? (
          <>
            <Row label="Shares you'll get" value={quote ? `~${fmtShares(quote.out)} ${sideLabel}` : "--"} />
            <Row
              label="Max payout if right"
              value={quote ? `$${fmtUsdc(quote.out)}` : "--"}
              sub="$1.00 per winning share, $0 if wrong"
            />
            <Row
              label="Est. return if right"
              value={formatSignedPct(estReturn)}
              tone={estReturn === null ? undefined : estReturn >= 0 ? "text-yes" : "text-no"}
            />
          </>
        ) : (
          <>
            <Row label="You receive" value={quote ? `~$${fmtUsdc(quote.out)} mUSDC` : "--"} />
            <Row
              label="Avg price per share"
              value={quote && amountRaw > 0 ? `${((quote.out / amountRaw) * 100).toFixed(1)}¢` : "--"}
            />
          </>
        )}
        <Row
          label={`Pool odds after (${sideLabel})`}
          value={sideAfter === null ? "--" : `${fmtPct(sidePrice)} → ${fmtPct(sideAfter)} ${arrow}`}
        />
        <Row label="Pool fee (2%)" value={quote ? `$${fmtUsdc(quote.fee)}` : "--"} />
      </dl>

      {notes.length > 0 && (
        <ul id={noteId} className="space-y-1.5" aria-live="polite">
          {notes.map((n, i) => (
            <li
              key={i}
              className={`flex items-start gap-2 rounded-[8px] border px-3 py-2 text-[13px] leading-snug ${
                n.tone === "error"
                  ? "border-no/40 bg-no/[0.06] text-fg"
                  : n.tone === "warn"
                    ? "border-warn/40 bg-warn/[0.06] text-fg"
                    : "border-line bg-well text-fg-muted"
              }`}
            >
              {n.tone === "hint" ? (
                <Info size={15} aria-hidden className="mt-0.5 shrink-0 text-fg-faint" />
              ) : (
                <AlertTriangle size={15} aria-hidden className={`mt-0.5 shrink-0 ${n.tone === "error" ? "text-no" : "text-warn"}`} />
              )}
              <span className="min-w-0">{n.text}</span>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={disabled}
        aria-busy={busy}
        className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] px-4 text-[15px] font-semibold transition-opacity ${ctaTone} ${
          disabled ? "cursor-not-allowed opacity-50" : "hover:opacity-90"
        }`}
      >
        {busy && <Loader2 size={17} aria-hidden className="animate-spin" />}
        <span>{busy ? busyLabel : ctaLabel}</span>
      </button>
      <p className="text-[11.5px] leading-snug text-fg-faint">
        {needsFund
          ? "One click claims $1,000 of free devnet play money, then places your bet. Not real money."
          : "Signed by your in-browser devnet wallet. Play money only, never real funds."}
      </p>
    </div>
  );
}

function ExpiredPanel({ pm, market }: { pm: PmAmmState; market: LoadedMarket }) {
  const key = market.key;
  const own = market.acct.authority.toBase58() === pm.burnerAddress;
  const resolving = !!pm.busy[`resolve:${key}`];
  const yesHeld = pm.balances.tok[`${key}:yes`] ?? 0;
  const noHeld = pm.balances.tok[`${key}:no`] ?? 0;
  return (
    <div className="mt-3 space-y-3">
      <div className="well px-3 py-3 text-[13.5px] text-fg-muted">
        <p className="font-medium text-fg">Trading closed at expiry.</p>
        <p className="mt-1">
          {own
            ? "This is your sandbox market. Settle it now using the live SOL price from Jupiter."
            : "Waiting for market creator to settle at live SOL price."}
        </p>
        {(yesHeld > 0 || noHeld > 0) && (
          <p className="num mt-2 text-[12.5px] text-fg-faint">
            Your shares: {fmtShares(yesHeld)} YES · {fmtShares(noHeld)} NO
          </p>
        )}
      </div>
      {own && (
        <button
          type="button"
          onClick={() => void pm.resolveSandbox(key)}
          disabled={resolving}
          aria-busy={resolving}
          className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-[15px] font-semibold text-ground ${
            resolving ? "cursor-not-allowed opacity-50" : "hover:opacity-90"
          }`}
        >
          {resolving && <Loader2 size={17} aria-hidden className="animate-spin" />}
          {resolving ? "Settling on Solana devnet…" : "Resolve Market Using Live SOL Price"}
        </button>
      )}
    </div>
  );
}

function SettledPanel({ pm, market }: { pm: PmAmmState; market: LoadedMarket }) {
  const key = market.key;
  const winner = market.acct.winningSide === 1 ? "yes" : market.acct.winningSide === 2 ? "no" : null;
  const own = market.acct.authority.toBase58() === pm.burnerAddress;
  const winHeld = winner ? (pm.balances.tok[`${key}:${winner}`] ?? 0) : 0;
  const loseHeld = winner ? (pm.balances.tok[`${key}:${winner === "yes" ? "no" : "yes"}`] ?? 0) : 0;
  const claiming = !!pm.busy[`claim:${key}`];
  const withdrawing = !!pm.busy[`claim-lp:${key}`];
  const canWithdraw = own && !pm.claimedLpSet.has(key);
  return (
    <div className="mt-3 space-y-3">
      <div className="well flex items-start gap-2.5 px-3 py-3">
        <CheckCircle2 size={18} aria-hidden className={`mt-0.5 shrink-0 ${winner === "no" ? "text-no" : "text-yes"}`} />
        <div className="min-w-0 text-[13.5px]">
          <p className="font-semibold text-fg">{winner ? `Settled: ${winner.toUpperCase()} won` : "Settled"}</p>
          {winHeld > 0 ? (
            <p className="mt-1 text-fg-muted">
              You hold <span className="num text-fg">{fmtShares(winHeld)}</span> winning {winner!.toUpperCase()} shares, worth{" "}
              <span className="num text-fg">${fmtUsdc(winHeld)}</span> play mUSDC.
            </p>
          ) : loseHeld > 0 ? (
            <p className="mt-1 text-fg-muted">Your {fmtShares(loseHeld)} shares on the other side expired worthless.</p>
          ) : (
            <p className="mt-1 text-fg-muted">No winning shares to claim on this market.</p>
          )}
        </div>
      </div>
      {winHeld > 0 && (
        <button
          type="button"
          onClick={() => void pm.claimWinnings(key)}
          disabled={claiming}
          aria-busy={claiming}
          className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] bg-yes px-4 text-[15px] font-semibold text-ground ${
            claiming ? "cursor-not-allowed opacity-50" : "hover:opacity-90"
          }`}
        >
          {claiming && <Loader2 size={17} aria-hidden className="animate-spin" />}
          {claiming ? "Confirming on Solana devnet…" : "Claim Winnings"}
        </button>
      )}
      {canWithdraw && (
        <button
          type="button"
          onClick={() => void pm.claimLpResiduals(key)}
          disabled={withdrawing}
          aria-busy={withdrawing}
          className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] border border-line-strong bg-raised px-4 text-[14px] font-medium text-fg ${
            withdrawing ? "cursor-not-allowed opacity-50" : "hover:border-accent"
          }`}
        >
          {withdrawing && <Loader2 size={16} aria-hidden className="animate-spin" />}
          {withdrawing ? "Withdrawing on Solana devnet…" : "Withdraw Remaining Pool Liquidity"}
        </button>
      )}
    </div>
  );
}

function Chip({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`num min-h-10 rounded-[8px] border text-[13px] transition-colors ${
        active ? "border-accent bg-raised text-fg" : "border-line bg-well text-fg-muted hover:border-line-strong hover:text-fg"
      } ${disabled ? "cursor-not-allowed opacity-45" : ""}`}
    >
      {children}
    </button>
  );
}

function AmountField({
  id,
  prefix,
  suffix,
  value,
  disabled,
  describedBy,
  onChange,
}: {
  id: string;
  prefix?: string;
  suffix: string;
  value: string;
  disabled?: boolean;
  describedBy?: string;
  onChange: (text: string) => void;
}) {
  return (
    <div
      className={`mt-2 flex min-h-11 items-center gap-2 rounded-[10px] border border-line-strong bg-well px-3 focus-within:border-accent ${
        disabled ? "opacity-50" : ""
      }`}
    >
      {prefix && <span className="num text-[16px] text-fg-muted">{prefix}</span>}
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder="0"
        value={value}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(e) => {
          const t = e.target.value.replace(/[^0-9.]/g, "");
          if (/^\d*\.?\d{0,6}$/.test(t)) onChange(t);
        }}
        className="num min-w-0 flex-1 bg-transparent py-2 text-[16px] text-fg outline-none placeholder:text-fg-faint focus-visible:outline-none"
      />
      <span className="shrink-0 text-[12.5px] text-fg-faint">{suffix}</span>
    </div>
  );
}

function Row({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-fg-muted">
        {label}
        {sub && <span className="block text-[11.5px] text-fg-faint">{sub}</span>}
      </dt>
      <dd className={`num shrink-0 text-right ${tone ?? "text-fg"}`}>{value}</dd>
    </div>
  );
}
