import { ExternalLink } from "lucide-react";

/** The one Solscan proof link (new tab, screen-reader note). */
export function ProofLink({ href, children, mono = false }: { href: string; children: string; mono?: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1 text-accent-hi hover:underline ${mono ? "num" : ""}`}
    >
      {children} <ExternalLink aria-hidden="true" className="size-3" />
      <span className="sr-only">(opens Solscan)</span>
    </a>
  );
}

/** The one "Show N more (showing X of Y)" pager button. Renders nothing when everything is shown. */
export function ShowMoreButton({ shown, total, page, onMore }: { shown: number; total: number; page: number; onMore: () => void }) {
  if (total <= shown) return null;
  return (
    <button
      type="button"
      onClick={onMore}
      className="mt-3 min-h-10 rounded-full border border-line-strong px-4 text-[13px] text-fg-muted hover:text-fg"
    >
      Show {Math.min(page, total - shown)} more (showing {shown} of {total})
    </button>
  );
}
