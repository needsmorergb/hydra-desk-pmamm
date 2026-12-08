import { useEffect, useRef, useState } from "react";

export type TickFlash = "hx-tick-up" | "hx-tick-down" | "";

const FLASH_MS = 650;

/**
 * Returns a one-shot flash class when `value` moves: green overlay on a rise,
 * red on a fall. Skips the first value seen (initial mount / first load) and
 * ignores null or non-finite values. Pass the value rounded to the precision
 * the UI displays so invisible jitter never flashes.
 */
export function useTickFlash(value: number | null | undefined): TickFlash {
  const prev = useRef<number | null>(null);
  const [flash, setFlash] = useState<TickFlash>("");

  useEffect(() => {
    if (value == null || !Number.isFinite(value)) return;
    const before = prev.current;
    prev.current = value;
    if (before == null || before === value) return;
    // re-trigger the CSS animation even on two moves in the same direction
    setFlash("");
    const raf = requestAnimationFrame(() =>
      setFlash(value > before ? "hx-tick-up" : "hx-tick-down"),
    );
    const t = window.setTimeout(() => setFlash(""), FLASH_MS + 50);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [value]);

  return flash;
}
