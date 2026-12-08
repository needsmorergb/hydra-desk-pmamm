import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import type { PmAmmState } from "../hooks/usePmAmm";
import type { AgentAction, UserTxRecord } from "../lib/types";
import { fmtPct, fmtShares, fmtUsdc, roundClampText, shortAddr, solscanTx } from "../lib/format";
import { isBuyDirection, pushesYesUp } from "../lib/marketView";
import { marketName } from "../lib/solana";
import { ProofLink, ShowMoreButton } from "./ListParts";
import { TabList, panelId, tabId } from "./TabList";
import { userTxAsAction } from "./SettledMarkets";

type Cat = "all" | "trades" | "safety" | "lifecycle";
type Tone = "yes" | "no" | "warn" | "accent";

interface Row {
  id: string;
  tsMs: number;
  iso: string;
  cat: Exclude<Cat, "all">;
  actor: "Bot" | "You";
  marketKey: string | null;
  action: string;
  tone: Tone;
  amount: string;
  rationale: string;
  sig: string | null;
  /** consecutive skips with the same key collapse into one group */
  groupKey: string | null;
}

type Item = { kind: "row"; row: Row } | { kind: "group"; id: string; rows: Row[] };

const PAGE = 40;
const GROUP_PREVIEW = 10;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** ISO → "12-07 18:36:01Z" */
function stamp(iso: string): string {
  return iso.length >= 19 ? `${iso.slice(5, 10)} ${iso.slice(11, 19)}Z` : "--";
}

/** "YES rich: pm 0.728 > fair 0.618 + 0.04" → "YES rich" */
function verdictOf(reason: string): string {
  const head = reason.split(":")[0].trim();
  return /^(YES|NO) (cheap|rich)$/i.test(head) ? head : "";
}

function toRow(a: AgentAction, i: number, actor: Row["actor"]): Row {
  const type = str(a.type);
  const iso = str(a.ts);
  const tsMs = Date.parse(iso) || 0;
  const marketKey = str(a.market) || null;
  const sig = typeof a.sig === "string" && a.sig.length >= 64 ? a.sig : null;
  const proposal = (a.proposal && typeof a.proposal === "object" ? a.proposal : {}) as Record<string, unknown>;
  const pool = num(a.pmPriceYes);
  const fair = num(proposal.fair);
  const verdict = verdictOf(str(proposal.reason));
  const base = { id: `${actor}-${i}-${iso}`, tsMs, iso, actor, marketKey, sig, groupKey: null as string | null };

  if (type === "swap") {
    const dir = str(a.direction) as NonNullable<UserTxRecord["direction"]>;
    const buy = isBuyDirection(dir);
    // buy YES and sell NO push YES up; so the side is YES exactly when "buy" and "pushes YES up" agree
    const side = buy === pushesYesUp(dir) ? "YES" : "NO";
    const amountIn = num(a.amountIn);
    const out = num(a.expectedOut);
    const amount = buy ? `$${fmtUsdc(amountIn)} → ~${fmtShares(out)} ${side}` : `${fmtShares(amountIn)} ${side} → ~$${fmtUsdc(out)}`;
    const parts: string[] = [];
    const after = num(a.priceAfter);
    if (pool !== null && after !== null) parts.push(`Pool ${fmtPct(pool)} → ${fmtPct(after)} YES`);
    else if (after !== null) parts.push(`Pool → ${fmtPct(after)} YES`);
    if (fair !== null) parts.push(`fair ${fmtPct(fair)}`);
    if (verdict) parts.push(verdict);
    else if (str(proposal.reason) === "manual" || str(a.decider) === "manual") parts.push("manual test trade");
    const notes = Array.isArray(a.cageNotes) ? (a.cageNotes as unknown[]).map(String).filter(Boolean) : [];
    if (notes.length) parts.push(`cage: ${notes.join("; ")}`);
    return {
      ...base,
      cat: "trades",
      action: `${buy ? "Buy" : "Sell"} ${side}`,
      tone: side === "YES" ? "yes" : "no",
      amount,
      rationale: roundClampText(parts.join(" · ")),
    };
  }

  if (type === "skip") {
    const pAction = str(proposal.action);
    const pSide = str(proposal.side).toUpperCase();
    const cage = str(a.cage);
    const usdc = num(proposal.usdc);
    const tokens = num(proposal.tokens);
    const parts: string[] = [];
    if (verdict && pool !== null && fair !== null) parts.push(`${verdict}: pool ${fmtPct(pool)} vs fair ${fmtPct(fair)}`);
    else if (pool !== null) parts.push(`pool ${fmtPct(pool)} YES`);
    parts.push(cage ? `blocked: ${cage}` : "no trade");
    return {
      ...base,
      cat: "safety",
      action: pAction ? `Blocked ${pAction === "sell" ? "Sell" : "Buy"} ${pSide}` : "Skipped",
      tone: "warn",
      amount: usdc !== null ? `$${usdc.toFixed(2)} proposed` : tokens !== null ? `${fmtShares(tokens)} ${pSide} proposed` : "--",
      rationale: roundClampText(parts.join(" · ")),
      groupKey: `${marketKey}|${cage}|${pAction}|${pSide}`,
    };
  }

  // lifecycle
  let action = type;
  let amount = "--";
  let rationale = "";
  if (type === "create") {
    action = "Opened market";
    const seed = num(a.seedUsdc);
    amount = seed !== null ? `$${seed.toLocaleString("en-US")} seed` : "--";
    const strike = num(a.strike);
    const open = num(a.fair) ?? (num(a.initialPriceBps) !== null ? (a.initialPriceBps as number) / 10_000 : null);
    rationale = [strike !== null ? `target $${strike.toFixed(2)}` : "", open !== null ? `opening odds ${fmtPct(open)} YES` : "", str(a.detail)]
      .filter(Boolean)
      .join(" · ");
  } else if (type === "resolve") {
    const side = str(a.side).toUpperCase();
    action = side ? `Settled: ${side} won` : "Settled";
    const spot = num(a.spot);
    const strike = num(a.strike);
    const late = num(a.lateBySecs);
    rationale = [
      spot !== null && strike !== null ? `SOL $${spot.toFixed(2)} vs target $${strike.toFixed(2)}` : "",
      late !== null && late > 0 ? `${late}s after expiry` : "",
      str(a.detail),
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (type === "claim") {
    action = "Claimed winnings";
    const t = num(a.tokens);
    amount = t !== null ? `${fmtShares(t)} ${str(a.side).toUpperCase()}` : "--";
    rationale = str(a.detail);
  } else if (type === "claim-lp-residuals") {
    action = "Withdrew LP";
    rationale = str(a.detail) || "remaining pool liquidity returned to the creator";
  } else if (type === "faucet") {
    action = "Funded wallet";
    const usd = num(a.amount);
    amount = usd !== null ? `$${usd.toLocaleString("en-US")} mUSDC` : "--";
    rationale = str(a.detail) || "devnet play money";
  }
  return { ...base, cat: "lifecycle", action, tone: "accent", amount, rationale: roundClampText(rationale) || "--" };
}

const TONE: Record<Tone, string> = {
  yes: "border-yes/35 bg-yes/10 text-yes",
  no: "border-no/35 bg-no/10 text-no",
  warn: "border-warn/35 bg-warn/10 text-warn",
  accent: "border-accent/35 bg-accent/10 text-accent-hi",
};

export interface LedgerFocus {
  marketKey: string;
  nonce: number;
}

/** The bot + your activity log with filters, grouped safety blocks and Solscan proof. */
export function DecisionLedger({ pm, focus }: { pm: PmAmmState; focus: LedgerFocus | null }) {
  const baseId = useId();
  const [cat, setCat] = useState<Cat>("all");
  const [market, setMarket] = useState<string | null>(null);
  const [group, setGroup] = useState(true);
  const [mine, setMine] = useState(true);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    if (!focus) return;
    setCat("all");
    setMarket(focus.marketKey);
    setShown(PAGE);
  }, [focus]);

  const allRows = useMemo(() => {
    const bot = pm.agentLog.actions.map((a, i) => toRow(a, i, "Bot"));
    const you = pm.userTxs.map((t, i) => toRow(userTxAsAction(t), i, "You"));
    return [...bot, ...you].sort((a, b) => b.tsMs - a.tsMs);
  }, [pm.agentLog.actions, pm.userTxs]);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of pm.agentLog.markets) map.set(r.marketPda, r.name);
    for (const m of [...pm.markets, ...pm.externalMarkets]) map.set(m.key, marketName(m));
    return map;
  }, [pm.agentLog.markets, pm.markets, pm.externalMarkets]);
  const nameOf = (k: string | null) => (k ? (names.get(k) ?? shortAddr(k)) : "--");

  const scoped = useMemo(
    () => allRows.filter((r) => (mine || r.actor === "Bot") && (market === null || r.marketKey === market)),
    [allRows, mine, market],
  );
  const counts = useMemo(() => {
    const c = { all: scoped.length, trades: 0, safety: 0, lifecycle: 0 };
    for (const r of scoped) c[r.cat]++;
    return c;
  }, [scoped]);
  const rows = useMemo(() => (cat === "all" ? scoped : scoped.filter((r) => r.cat === cat)), [scoped, cat]);

  const items = useMemo<Item[]>(() => {
    if (!group) return rows.map((row) => ({ kind: "row", row }));
    const out: Item[] = [];
    for (const row of rows) {
      const last = out[out.length - 1];
      const lastKey = last ? (last.kind === "group" ? last.rows[0].groupKey : last.row.groupKey) : null;
      if (row.groupKey && last && lastKey === row.groupKey) {
        if (last.kind === "group") last.rows.push(row);
        else out[out.length - 1] = { kind: "group", id: `g-${last.row.id}`, rows: [last.row, row] };
      } else out.push({ kind: "row", row });
    }
    return out;
  }, [rows, group]);

  const marketOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const r of allRows) if (r.marketKey && (mine || r.actor === "Bot")) seen.add(r.marketKey);
    if (market) seen.add(market);
    return [...seen].map((k) => ({ key: k, label: nameOf(k) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRows, mine, market, names]);

  const dirty = cat !== "all" || market !== null || !group || !mine;
  const clear = () => {
    setCat("all");
    setMarket(null);
    setGroup(true);
    setMine(true);
    setShown(PAGE);
  };

  const visible = items.slice(0, shown);
  const tabs = [
    { key: "all" as const, label: "All", count: counts.all },
    { key: "trades" as const, label: "Trades", count: counts.trades },
    { key: "safety" as const, label: "Safety Blocks", count: counts.safety },
    { key: "lifecycle" as const, label: "Lifecycle", count: counts.lifecycle },
  ];

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <TabList
          tabs={tabs}
          value={cat}
          onChange={(k) => {
            setCat(k);
            setShown(PAGE);
          }}
          idBase={baseId}
          ariaLabel="Log category"
          variant="segmented"
          className="self-start"
        />
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <MarketPicker
            options={marketOptions}
            value={market}
            onChange={(k) => {
              setMarket(k);
              setShown(PAGE);
            }}
          />
          <Pill pressed={group} onClick={() => setGroup((g) => !g)}>
            Group repeated blocks
          </Pill>
          <Pill pressed={mine} onClick={() => setMine((m) => !m)}>
            Include my bets
          </Pill>
          {dirty && (
            <button
              type="button"
              onClick={clear}
              className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-[12.5px] text-fg-muted hover:bg-raised hover:text-fg"
            >
              <X aria-hidden="true" className="size-3.5" /> Clear filters
            </button>
          )}
        </div>
      </div>

      <div role="tabpanel" id={panelId(baseId, cat)} aria-labelledby={tabId(baseId, cat)} className="mt-3 min-w-0">
        {pm.initialLoading ? (
          <span className="skeleton block h-48" />
        ) : items.length === 0 ? (
          <p className="well px-4 py-6 text-center text-[14px] text-fg-muted">No log entries match these filters.</p>
        ) : (
          <>
            {/* Desktop / tablet: table */}
            <div className="well hidden overflow-x-auto md:block">
              <table className="w-full min-w-[860px] border-collapse text-left text-[13px]">
                <caption className="sr-only">Bot and wallet activity, newest first</caption>
                <thead>
                  <tr className="border-b border-line text-[12px] text-fg-faint">
                    <th scope="col" className="px-3 py-2.5 font-medium">Time UTC</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Action</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Market</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Amount</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Odds &amp; Rationale</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Proof</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((it) =>
                    it.kind === "row" ? (
                      <TableRow key={it.row.id} row={it.row} nameOf={nameOf} />
                    ) : (
                      <GroupRows key={it.id} id={`${baseId}-${it.id}-t`} rows={it.rows} nameOf={nameOf} variant="table" />
                    ),
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile: stacked cards */}
            <ul className="space-y-2 md:hidden">
              {visible.map((it) =>
                it.kind === "row" ? (
                  <li key={it.row.id}>
                    <RowCard row={it.row} nameOf={nameOf} />
                  </li>
                ) : (
                  <li key={it.id}>
                    <GroupRows id={`${baseId}-${it.id}-c`} rows={it.rows} nameOf={nameOf} variant="card" />
                  </li>
                ),
              )}
            </ul>

            <ShowMoreButton shown={shown} total={items.length} page={PAGE} onMore={() => setShown((n) => n + PAGE)} />
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Badge({ tone, children }: { tone: Tone; children: string }) {
  return <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-medium ${TONE[tone]}`}>{children}</span>;
}

function Proof({ sig }: { sig: string | null }) {
  if (!sig) return <span className="text-fg-faint">no tx</span>;
  return (
    <ProofLink href={solscanTx(sig)} mono>
      {shortAddr(sig, 4, 4)}
    </ProofLink>
  );
}

function TableRow({
  row,
  nameOf,
  nested = false,
  id,
}: {
  row: Row;
  nameOf: (k: string | null) => string;
  nested?: boolean;
  id?: string;
}) {
  return (
    <tr id={id} className={`border-b border-line last:border-b-0 ${nested ? "bg-surface" : ""}`}>
      <td className={`num whitespace-nowrap px-3 py-2.5 text-fg-muted ${nested ? "pl-8" : ""}`}>{stamp(row.iso)}</td>
      <td className="whitespace-nowrap px-3 py-2.5">
        <Badge tone={row.tone}>{row.action}</Badge>
        {row.actor === "You" && <span className="ml-1.5 text-[12px] text-accent-hi">You</span>}
      </td>
      <td className="max-w-[200px] truncate px-3 py-2.5 text-fg-muted" title={nameOf(row.marketKey)}>
        {nameOf(row.marketKey)}
      </td>
      <td className="num whitespace-nowrap px-3 py-2.5 text-right text-fg">{row.amount}</td>
      <td className="px-3 py-2.5 text-fg-muted">{row.rationale}</td>
      <td className="whitespace-nowrap px-3 py-2.5">
        <Proof sig={row.sig} />
      </td>
    </tr>
  );
}

function RowCard({ row, nameOf }: { row: Row; nameOf: (k: string | null) => string }) {
  return (
    <div className="card min-w-0 px-3 py-3 text-[13px]">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <Badge tone={row.tone}>{row.action}</Badge>
          {row.actor === "You" && <span className="text-[12px] text-accent-hi">You</span>}
        </span>
        <span className="num shrink-0 text-[12px] text-fg-faint">{stamp(row.iso)}</span>
      </div>
      <p className="mt-1.5 truncate text-fg-muted">{nameOf(row.marketKey)}</p>
      <p className="num mt-1 text-fg">{row.amount}</p>
      <p className="mt-1 break-words text-fg-muted">{row.rationale}</p>
      <p className="mt-1.5 text-[12.5px]">
        <Proof sig={row.sig} />
      </p>
    </div>
  );
}

function GroupRows({
  id,
  rows,
  nameOf,
  variant,
}: {
  id: string;
  rows: Row[];
  nameOf: (k: string | null) => string;
  variant: "table" | "card";
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const head = rows[0];
  const span = `${stamp(rows[rows.length - 1].iso)} – ${stamp(head.iso).slice(6)}`;
  const inner = all ? rows : rows.slice(0, GROUP_PREVIEW);
  const toggle = (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={id}
      onClick={() => setOpen((o) => !o)}
      className="inline-flex min-h-8 items-center gap-1.5 text-left text-fg hover:text-accent-hi"
    >
      {open ? <ChevronDown aria-hidden="true" className="size-4 shrink-0" /> : <ChevronRight aria-hidden="true" className="size-4 shrink-0" />}
      <Badge tone="warn">{`${head.action} ×${rows.length}`}</Badge>
    </button>
  );
  const more = !all && rows.length > GROUP_PREVIEW && (
    <button type="button" onClick={() => setAll(true)} className="min-h-9 px-3 text-[12.5px] text-accent-hi hover:underline">
      Show all {rows.length}
    </button>
  );

  if (variant === "table") {
    return (
      <>
        <tr className="border-b border-line">
          <td className="num whitespace-nowrap px-3 py-2.5 text-fg-muted">{stamp(head.iso)}</td>
          <td className="whitespace-nowrap px-3 py-2">{toggle}</td>
          <td className="max-w-[200px] truncate px-3 py-2.5 text-fg-muted">{nameOf(head.marketKey)}</td>
          <td className="num whitespace-nowrap px-3 py-2.5 text-right text-fg">{head.amount}</td>
          <td className="px-3 py-2.5 text-fg-muted">
            {head.rationale} <span className="text-fg-faint">· repeated {rows.length}× ({span})</span>
          </td>
          <td className="whitespace-nowrap px-3 py-2.5 text-fg-faint">no tx</td>
        </tr>
        {open &&
          inner.map((r, i) => (
            <TableRow key={r.id} row={r} nameOf={nameOf} nested id={i === 0 ? id : undefined} />
          ))}
        {open && more && (
          <tr className="border-b border-line bg-surface">
            <td colSpan={6} className="px-8 py-1">
              {more}
            </td>
          </tr>
        )}
        {/* keeps aria-controls valid while collapsed */}
        {!open && (
          <tr id={id} hidden>
            <td colSpan={6} />
          </tr>
        )}
      </>
    );
  }

  return (
    <div className="card min-w-0 px-3 py-3 text-[13px]">
      <div className="flex items-center justify-between gap-2">
        {toggle}
        <span className="num shrink-0 text-[12px] text-fg-faint">{stamp(head.iso)}</span>
      </div>
      <p className="mt-1.5 truncate text-fg-muted">{nameOf(head.marketKey)}</p>
      <p className="mt-1 break-words text-fg-muted">
        {head.rationale} <span className="text-fg-faint">· repeated {rows.length}×</span>
      </p>
      <div id={id} hidden={!open} className="mt-2 space-y-1.5">
        {open &&
          inner.map((r) => (
            <div key={r.id} className="flex flex-wrap justify-between gap-x-3 border-t border-line pt-1.5 text-[12.5px]">
              <span className="num text-fg-faint">{stamp(r.iso)}</span>
              <span className="text-fg-muted">{r.rationale}</span>
            </div>
          ))}
        {open && more}
      </div>
    </div>
  );
}

function Pill({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors ${
        pressed ? "border-accent/50 bg-accent/10 text-fg" : "border-line-strong text-fg-muted hover:text-fg"
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex size-3.5 items-center justify-center rounded-full border ${pressed ? "border-accent bg-accent text-ground" : "border-line-strong"}`}
      >
        {pressed && <Check className="size-2.5" strokeWidth={3} />}
      </span>
      {children}
    </button>
  );
}

function MarketPicker({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string }[];
  value: string | null;
  onChange: (k: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const all = [{ key: null as string | null, label: "All markets" }, ...options];
  const current = all.find((o) => o.key === value) ?? all[0];

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    listRef.current?.focus();
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open]);

  const openList = () => {
    setActive(Math.max(0, all.findIndex((o) => o.key === value)));
    setOpen(true);
  };
  const pick = (i: number) => {
    onChange(all[i].key);
    setOpen(false);
    btnRef.current?.focus();
  };
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === "ArrowDown") setActive((a) => Math.min(all.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(all.length - 1);
    else if (e.key === "Enter" || e.key === " ") pick(active);
    else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Escape") btnRef.current?.focus();
      return;
    } else return;
    e.preventDefault();
  };
  const optId = (i: number) => `${listId}-opt-${i}`;

  useEffect(() => {
    if (open) document.getElementById(optId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  return (
    <div ref={wrapRef} className="relative min-w-0">
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Market filter: ${current.label}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openList();
          }
        }}
        className={`inline-flex min-h-9 max-w-[240px] items-center gap-1.5 rounded-full border px-3 text-[12.5px] ${
          value ? "border-accent/50 bg-accent/10 text-fg" : "border-line-strong text-fg-muted hover:text-fg"
        }`}
      >
        <span className="truncate">{current.label}</span>
        <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label="Markets"
          aria-activedescendant={optId(active)}
          onKeyDown={onListKey}
          className="absolute left-0 z-30 mt-1 max-h-72 w-[min(300px,calc(100vw-32px))] overflow-y-auto rounded-[10px] border border-line-strong bg-raised p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
        >
          {all.map((o, i) => {
            const selected = o.key === value;
            return (
              <li
                key={o.key ?? "all"}
                id={optId(i)}
                role="option"
                aria-selected={selected}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(i)}
                className={`flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 text-[13px] ${
                  i === active ? "bg-well text-fg" : "text-fg-muted"
                }`}
              >
                <span className="truncate">{o.label}</span>
                {selected && <Check aria-hidden="true" className="size-3.5 shrink-0 text-accent-hi" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
