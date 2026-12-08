/**
 * 1200×675 (16:9) X flex card drawn on a plain HTML canvas: no libraries.
 * Two modes: the player's weekly rank, and a just-locked race pick.
 * Every number on the card comes from the arena API or the confirmed bet.
 */
import { shortAddr } from "./format";
import { fmtSignedUsd } from "./arena";
import { ARENA_SHARE_URL, RACE_SHARE_URL, X_HANDLE } from "./solana";

export const FLEX_W = 1200;
export const FLEX_H = 675;
const CREST_SRC = "./brand/icon-512.png";

interface CardBase {
  wallet: string;
  handle: string | null;
  seasonNumber: number;
  /** "6d 12h 41m" */
  seasonLeft: string;
}

export interface RankCardSpec extends CardBase {
  kind: "rank";
  /** null before the first recorded bet */
  rank: number | null;
  inPrizeZone: boolean;
  netPnlUsdc: number | null;
  roiPct: number | null;
  wins: number;
  totalBets: number;
  currentStreak: number;
}

export interface PickCardInput {
  ticker: string;
  name: string;
  mint: string;
  side: "yes" | "no";
  usd: number;
}

export interface PickCardSpec extends CardBase, PickCardInput {
  kind: "pick";
}

export type FlexCardSpec = RankCardSpec | PickCardSpec;

const C = {
  ground: "#030409",
  fg: "#f6f7fa",
  muted: "rgba(246,247,250,0.72)",
  faint: "rgba(246,247,250,0.5)",
  accent: "#4ba1e4",
  accentHi: "#a6d2f9",
  gold: "#f5c542",
  silver: "#c8d6e8",
  bronze: "#e08d58",
  yes: "#00ff9d",
  no: "#ff3b6b",
  line: "rgba(150,170,255,0.16)",
};
const SANS = `"Archivo", ui-sans-serif, system-ui, sans-serif`;
const MONO = `"IBM Plex Mono", ui-monospace, monospace`;

const playerName = (s: CardBase) => (s.handle ? `@${s.handle}` : shortAddr(s.wallet, 4, 4));
const tickerOf = (t: string) => (t ? (t.startsWith("$") ? t : `$${t}`) : "$TOKEN");
const fmtRoi = (v: number | null) =>
  v === null || !Number.isFinite(v) ? "--" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

let crestPromise: Promise<HTMLImageElement | null> | null = null;
function loadCrest(): Promise<HTMLImageElement | null> {
  crestPromise ??= new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = CREST_SRC;
  });
  return crestPromise;
}

async function loadFonts(): Promise<void> {
  if (!("fonts" in document)) return;
  try {
    await Promise.all([
      document.fonts.load(`800 64px ${SANS}`),
      document.fonts.load(`600 20px ${MONO}`),
      document.fonts.load(`500 20px ${MONO}`),
    ]);
  } catch {
    /* system fallback fonts still draw */
  }
}

/** Set `font` at the largest size <= `max` that fits `maxW`. Returns the size used. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: string, family: string, max: number, maxW: number, min = 14): number {
  let size = max;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > min && ctx.measureText(text).width > maxW) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Pill with text; returns its width. `align: "right"` anchors at x = right edge. */
function pill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  o: { color: string; bg: string; size?: number; align?: "left" | "right"; weight?: string; family?: string; padX?: number },
): number {
  const size = o.size ?? 15;
  ctx.font = `${o.weight ?? "600"} ${size}px ${o.family ?? MONO}`;
  const padX = o.padX ?? 16;
  const w = ctx.measureText(text).width + padX * 2;
  const h = size + 18;
  const left = o.align === "right" ? x - w : x;
  roundRect(ctx, left, y, w, h, h / 2);
  ctx.fillStyle = o.bg;
  ctx.fill();
  ctx.strokeStyle = o.color;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = o.color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + padX, y + h / 2 + 1);
  ctx.textBaseline = "alphabetic";
  return w;
}

function flame(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  // teardrop flame, base at (x, y), height ~ s
  const g = ctx.createLinearGradient(x, y - s, x, y);
  g.addColorStop(0, "#ffd36b");
  g.addColorStop(1, "#ff5a1f");
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.bezierCurveTo(x + s * 0.55, y - s * 0.55, x + s * 0.45, y, x, y);
  ctx.bezierCurveTo(x - s * 0.45, y, x - s * 0.55, y - s * 0.5, x - s * 0.1, y - s * 0.72);
  ctx.bezierCurveTo(x - s * 0.05, y - s * 0.5, x + s * 0.05, y - s * 0.62, x, y - s);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
}

function background(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = C.ground;
  ctx.fillRect(0, 0, FLEX_W, FLEX_H);

  const g1 = ctx.createRadialGradient(260, -40, 20, 260, -40, 760);
  g1.addColorStop(0, "rgba(75,161,228,0.42)");
  g1.addColorStop(1, "rgba(75,161,228,0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, FLEX_W, FLEX_H);

  const g2 = ctx.createRadialGradient(1080, 720, 20, 1080, 720, 620);
  g2.addColorStop(0, "rgba(120,90,255,0.22)");
  g2.addColorStop(1, "rgba(120,90,255,0)");
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, FLEX_W, FLEX_H);

  // coordinate grid
  ctx.strokeStyle = "rgba(150,170,255,0.055)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= FLEX_W; x += 48) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, FLEX_H);
  }
  for (let y = 0; y <= FLEX_H; y += 48) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(FLEX_W, y + 0.5);
  }
  ctx.stroke();

  // gold → electric-blue hairline frame
  const frame = ctx.createLinearGradient(0, 0, FLEX_W, FLEX_H);
  frame.addColorStop(0, "rgba(245,197,66,0.85)");
  frame.addColorStop(0.45, "rgba(75,161,228,0.55)");
  frame.addColorStop(1, "rgba(166,210,249,0.85)");
  roundRect(ctx, 18, 18, FLEX_W - 36, FLEX_H - 36, 26);
  ctx.strokeStyle = frame;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function header(ctx: CanvasRenderingContext2D, crest: HTMLImageElement | null, spec: FlexCardSpec) {
  const x = 56;
  if (crest) {
    ctx.save();
    ctx.shadowColor = "rgba(75,161,228,0.7)";
    ctx.shadowBlur = 24;
    ctx.drawImage(crest, x, 44, 76, 76);
    ctx.restore();
  }
  const tx = crest ? x + 92 : x;
  ctx.fillStyle = C.fg;
  ctx.font = `800 32px ${SANS}`;
  ctx.fillText("HYDRA ARENA", tx, 80);
  ctx.fillStyle = C.accentHi;
  ctx.font = `600 16px ${MONO}`;
  ctx.fillText(`SEASON ${spec.seasonNumber} · WEEKLY LEADERBOARD`, tx, 108);

  pill(ctx, "SOLANA DEVNET · FREE ARENA", FLEX_W - 56, 52, {
    color: C.accentHi,
    bg: "rgba(75,161,228,0.12)",
    align: "right",
  });
}

function footer(ctx: CanvasRenderingContext2D, left: string, url: string) {
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(56, 588.5);
  ctx.lineTo(FLEX_W - 56, 588.5);
  ctx.stroke();

  ctx.fillStyle = C.muted;
  ctx.font = `500 18px ${MONO}`;
  ctx.fillText(left, 56, 626);

  ctx.textAlign = "right";
  ctx.fillStyle = C.accentHi;
  ctx.font = `700 24px ${SANS}`;
  ctx.fillText(url, FLEX_W - 56, 628);
  ctx.textAlign = "left";
}

function statTile(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, value: string, color: string, flameIcon = false) {
  roundRect(ctx, x, y, w, h, 16);
  ctx.fillStyle = "rgba(10,12,20,0.78)";
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = C.faint;
  ctx.font = `600 14px ${MONO}`;
  ctx.fillText(label, x + 20, y + 32);
  const vx = flameIcon ? x + 52 : x + 20;
  if (flameIcon) flame(ctx, x + 32, y + h - 22, 34);
  fitFont(ctx, value, "800", SANS, 40, w - (vx - x) - 18, 18);
  ctx.fillStyle = color;
  ctx.fillText(value, vx, y + h - 24);
}

function drawRank(ctx: CanvasRenderingContext2D, s: RankCardSpec) {
  const name = playerName(s);
  fitFont(ctx, name, "800", SANS, 48, 560, 22);
  ctx.fillStyle = C.fg;
  ctx.fillText(name, 56, 200);

  const rankColor = s.rank === 1 ? C.gold : s.rank === 2 ? C.silver : s.rank === 3 ? C.bronze : C.accentHi;
  const rankText = s.rank !== null ? `#${s.rank}` : "UNRANKED";
  fitFont(ctx, rankText, "800", SANS, s.rank !== null ? 200 : 104, 560, 40);
  const grad = ctx.createLinearGradient(56, 250, 56, 430);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(1, rankColor);
  ctx.save();
  ctx.shadowColor = rankColor;
  ctx.shadowBlur = 36;
  ctx.fillStyle = grad;
  ctx.fillText(rankText, 50, 420);
  ctx.restore();

  if (s.inPrizeZone) {
    pill(ctx, "TOP 3 · HYDRA ACCESS ZONE", 56, 460, { color: C.gold, bg: "rgba(245,197,66,0.14)", size: 20 });
  } else {
    pill(ctx, s.rank === null ? "CHASING TOP 3 · BET TO GET RANKED" : "CHASING TOP 3 · HYDRA ACCESS", 56, 460, {
      color: C.accentHi,
      bg: "rgba(75,161,228,0.12)",
      size: 20,
    });
  }
  ctx.fillStyle = C.faint;
  ctx.font = `500 16px ${MONO}`;
  ctx.fillText("Top 3 each week win Hydra Access", 56, 540);

  // stats 2×2 on the right
  const x0 = 660;
  const w = 232;
  const h = 128;
  const gap = 20;
  const pnl = s.netPnlUsdc;
  statTile(
    ctx,
    x0,
    170,
    w * 2 + gap,
    h,
    "NET P&L (TEST mUSDC)",
    pnl === null ? "--" : `${fmtSignedUsd(pnl)} mUSDC`,
    pnl === null ? C.muted : pnl > 0 ? C.yes : pnl < 0 ? C.no : C.fg,
  );
  statTile(ctx, x0, 170 + h + gap, w, h, "ROI", fmtRoi(s.roiPct), C.fg);
  statTile(ctx, x0 + w + gap, 170 + h + gap, w, h, "WINS / BETS", `${s.wins} / ${s.totalBets}`, C.fg);
  const streakTxt = s.currentStreak > 0 ? `${s.currentStreak} STREAK` : "NO STREAK";
  statTile(ctx, x0, 170 + (h + gap) * 2, w * 2 + gap, 96, "WIN STREAK", streakTxt, s.currentStreak >= 2 ? "#ffb347" : C.fg, s.currentStreak >= 2);
}

function drawPick(ctx: CanvasRenderingContext2D, s: PickCardSpec) {
  pill(ctx, "PICK LOCKED", 56, 156, { color: C.yes, bg: "rgba(0,255,157,0.1)", size: 18 });

  const ticker = tickerOf(s.ticker);
  fitFont(ctx, ticker, "800", SANS, 150, 600, 48);
  const grad = ctx.createLinearGradient(56, 220, 56, 360);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(1, C.accentHi);
  ctx.save();
  ctx.shadowColor = "rgba(75,161,228,0.8)";
  ctx.shadowBlur = 30;
  ctx.fillStyle = grad;
  ctx.fillText(ticker, 50, 342);
  ctx.restore();

  const sideColor = s.side === "yes" ? C.yes : C.no;
  const sideW = pill(ctx, s.side.toUpperCase(), 56, 372, {
    color: sideColor,
    bg: s.side === "yes" ? "rgba(0,255,157,0.12)" : "rgba(255,59,107,0.12)",
    size: 30,
    family: SANS,
    weight: "800",
    padX: 26,
  });
  ctx.fillStyle = C.muted;
  ctx.font = `600 22px ${SANS}`;
  ctx.fillText(
    s.side === "yes" ? `to gain the most this hour · $${s.usd} test mUSDC` : `to not gain the most · $${s.usd} test mUSDC`,
    56 + sideW + 18,
    408,
  );

  if (s.name) {
    fitFont(ctx, s.name, "600", SANS, 24, 1000, 16);
    ctx.fillStyle = C.fg;
    ctx.fillText(s.name, 56, 478);
  }
  ctx.fillStyle = C.faint;
  ctx.font = `600 14px ${MONO}`;
  ctx.fillText("MINT", 56, 516);
  if (s.mint) {
    fitFont(ctx, s.mint, "500", MONO, 22, 1000, 14);
    ctx.fillStyle = C.accentHi;
    ctx.fillText(s.mint, 108, 517);
  }

  // right: player
  const right = FLEX_W - 56;
  ctx.textAlign = "right";
  const name = playerName(s);
  fitFont(ctx, name, "800", SANS, 40, 420, 20);
  ctx.fillStyle = C.fg;
  ctx.fillText(name, right, 200);
  ctx.fillStyle = C.gold;
  ctx.font = `700 20px ${SANS}`;
  ctx.fillText("Chasing Top 3 Hydra Access", right, 236);
  ctx.textAlign = "left";
}

/** Draw the card into `canvas` at exactly 1200×675. */
export async function renderFlexCard(canvas: HTMLCanvasElement, spec: FlexCardSpec): Promise<void> {
  canvas.width = FLEX_W;
  canvas.height = FLEX_H;
  const [crest] = await Promise.all([loadCrest(), loadFonts()]);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  background(ctx);
  header(ctx, crest, spec);
  if (spec.kind === "rank") {
    drawRank(ctx, spec);
    footer(ctx, `Season ${spec.seasonNumber} ends in ${spec.seasonLeft}`, "hydraswarm.si/pmamm");
  } else {
    drawPick(ctx, spec);
    footer(ctx, `Hourly 5-Token Race · Season ${spec.seasonNumber} ends in ${spec.seasonLeft}`, "hydraswarm.si/pmamm/#race");
  }
}

/** Pre-filled X post text for the card. */
export function flexShareText(spec: FlexCardSpec): string {
  if (spec.kind === "rank") {
    const head =
      spec.rank === null
        ? `I'm in Season ${spec.seasonNumber} of the HYDRA Arena, chasing Top 3 and Hydra Access.`
        : spec.inPrizeZone
          ? `#${spec.rank} on the HYDRA Arena weekly board. In the Top 3 Hydra Access zone.`
          : `#${spec.rank} on the HYDRA Arena weekly board, chasing Top 3 and Hydra Access.`;
    const stats =
      spec.netPnlUsdc === null
        ? null
        : `Net ${fmtSignedUsd(spec.netPnlUsdc)} test mUSDC · ROI ${fmtRoi(spec.roiPct)} · ${spec.wins}/${spec.totalBets} wins`;
    return [head, stats, `Free Solana devnet races by ${X_HANDLE}`, ARENA_SHARE_URL].filter(Boolean).join("\n");
  }
  return [
    `Pick locked: ${tickerOf(spec.ticker)} ${spec.side.toUpperCase()} in this hour's HYDRA 5-Token Race.`,
    spec.mint ? `Mint: ${spec.mint}` : null,
    `Chasing Top 3 Hydra Access with ${X_HANDLE}`,
    RACE_SHARE_URL,
  ]
    .filter(Boolean)
    .join("\n");
}

export const xIntentUrl = (text: string) => `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`;

export function flexFileName(spec: FlexCardSpec): string {
  return spec.kind === "rank"
    ? `hydra-arena-season${spec.seasonNumber}-rank.png`
    : `hydra-arena-pick-${(spec.ticker || "token").replace(/[^A-Za-z0-9]/g, "").toLowerCase()}.png`;
}
