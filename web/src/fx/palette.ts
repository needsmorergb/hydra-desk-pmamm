// Hydra abyssal palette tokens + pre-baked 128x32 bioluminescent sprite atlas (zero shadowBlur).

export const FX_COLORS = [
  { core: "#4BA1E4", halo: "#A6D2F9", stroke: "rgba(75, 161, 228, 0.72)" },   // 0 = Hydra Cyan/Blue
  { core: "#00ff9d", halo: "#34D399", stroke: "rgba(0, 255, 157, 0.78)" },    // 1 = Emerald YES
  { core: "#ff2a5f", halo: "#ff6b8b", stroke: "rgba(255, 42, 95, 0.78)" },    // 2 = Coral-Red NO
  { core: "#FCD34D", halo: "#F59E0B", stroke: "rgba(252, 211, 77, 0.78)" },   // 3 = Faucet Gold
] as const;

export function createSpriteAtlas(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 32;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  FX_COLORS.forEach((tok, i) => {
    const cx = i * 32 + 16;
    const cy = 16;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 15);
    g.addColorStop(0.0, "rgba(255, 255, 255, 0.95)");
    g.addColorStop(0.18, tok.core);
    g.addColorStop(0.52, tok.halo + "38");
    g.addColorStop(1.0, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(i * 32, 0, 32, 32);
  });
  return c;
}
