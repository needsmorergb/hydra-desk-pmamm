import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<K extends string> {
  key: K;
  label: ReactNode;
  /** optional count badge, e.g. "(12)" */
  count?: number;
}

/** Stable ids so a tab and its panel point at each other. */
export const tabId = (base: string, key: string) => `${base}-tab-${key}`;
export const panelId = (base: string, key: string) => `${base}-panel-${key}`;

interface TabListProps<K extends string> {
  tabs: TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  /** from useId(); panels use panelId(idBase, key) */
  idBase: string;
  ariaLabel: string;
  /** "underline" for view switchers, "segmented" for compact filters */
  variant?: "underline" | "segmented";
  /** segmented only: tabs split the full width in an equal-column grid below `sm` */
  fullWidthMobile?: boolean;
  /** columns of that mobile grid (default 2) */
  mobileCols?: 2 | 3;
  className?: string;
}

/**
 * The one accessible roving-tabindex tablist (ArrowLeft/Right, Home/End).
 * Every tab strip on the page uses it: chart views, the workbench and ledger filters.
 */
export function TabList<K extends string>({
  tabs,
  value,
  onChange,
  idBase,
  ariaLabel,
  variant = "underline",
  fullWidthMobile = false,
  mobileCols = 2,
  className = "",
}: TabListProps<K>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  // sliding ink under the selected tab; measured from layout, moved with transform only
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  const selectedIndex = tabs.findIndex((t) => t.key === value);
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[selectedIndex];
      if (!el) {
        setInk(null);
        return;
      }
      const x = el.offsetLeft;
      const w = el.offsetWidth;
      setInk((prev) => (prev && prev.x === x && prev.w === w ? prev : { x, w }));
    };
    measure();
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    for (const b of refs.current) if (b) ro.observe(b);
    return () => ro.disconnect();
  }, [selectedIndex, tabs.length]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = Math.max(
      0,
      tabs.findIndex((t) => t.key === value),
    );
    let n = i;
    if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    else return;
    e.preventDefault();
    onChange(tabs[n].key);
    refs.current[n]?.focus();
  };

  const segmented = variant === "segmented";
  const grid = segmented && fullWidthMobile;
  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKey}
      className={`relative min-w-0 max-w-full gap-1 ${
        grid ? `grid w-full ${mobileCols === 3 ? "grid-cols-3" : "grid-cols-2"} sm:inline-flex sm:w-auto` : "flex overflow-x-auto"
      } ${segmented ? "rounded-[10px] border border-line bg-surface p-1" : "-mx-1 px-1 py-1"} ${className}`}
    >
      {ink && (
        <span
          aria-hidden
          className="hx-tab-ink"
          style={{ transform: `translateX(${ink.x}px) scaleX(${ink.w})`, bottom: segmented ? 4 : 4 }}
        />
      )}
      {tabs.map((t, i) => {
        const selected = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={tabId(idBase, t.key)}
            aria-selected={selected}
            aria-controls={panelId(idBase, t.key)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={`hx-press shrink-0 whitespace-nowrap rounded-[8px] font-medium ${
              segmented
                ? grid
                  ? "min-h-10 min-w-0 px-1.5 text-[13px] sm:min-h-9 sm:px-3 sm:text-[12.5px]"
                  : "min-h-9 px-3 text-[12.5px]"
                : "min-h-10 px-3 text-[13px]"
            } ${selected ? "bg-raised text-fg" : "text-fg-muted hover:text-fg"}`}
          >
            {t.label}
            {t.count !== undefined && <span className="num ml-1.5 text-fg-faint">({t.count})</span>}
          </button>
        );
      })}
    </div>
  );
}
