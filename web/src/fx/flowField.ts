// Analytical divergence-free 2D curl flow field for bioluminescent liquidity currents.

export function evalCurl(x: number, y: number, time: number, out: [number, number]): void {
  const k = 0.0022;
  const nx = x * k;
  const ny = y * k;
  const t1 = time * 0.14;
  const t2 = time * 0.09;
  const c2 = Math.cos(1.7 * nx - 1.3 * ny + t2 * 1.4);
  out[0] = -Math.sin(nx + t1) * Math.sin(ny - t2) - 0.65 * c2;
  out[1] = -Math.cos(nx + t1) * Math.cos(ny - t2) - 0.85 * c2;
}
