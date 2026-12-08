import { useRef, type KeyboardEvent, type ReactNode } from "react";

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
  className?: string;
}

/**
 * The one accessible roving-tabindex tablist (ArrowLeft/Right, Home/End).
 * Every tab strip on the page uses it: chart views, the workbench and ledger filters.
 */
export function TabList<K extends string>({ tabs, value, onChange, idBase, ariaLabel, variant = "underline", className = "" }: TabListProps<K>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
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
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKey}
      className={`flex min-w-0 max-w-full gap-1 overflow-x-auto ${
        segmented ? "rounded-[10px] border border-line bg-surface p-1" : "-mx-1 px-1 py-1"
      } ${className}`}
    >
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
            className={`shrink-0 whitespace-nowrap rounded-[8px] font-medium transition-colors ${
              segmented ? "min-h-9 px-3 text-[12.5px]" : "min-h-10 px-3 text-[13px]"
            } ${
              selected
                ? segmented
                  ? "bg-raised text-fg"
                  : "bg-raised text-fg shadow-[inset_0_-2px_0_var(--color-accent)]"
                : "text-fg-muted hover:text-fg"
            }`}
          >
            {t.label}
            {t.count !== undefined && <span className="num ml-1.5 text-fg-faint">({t.count})</span>}
          </button>
        );
      })}
    </div>
  );
}
