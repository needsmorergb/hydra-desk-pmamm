import { useEffect, useRef, useState } from "react";
import { Copy, Download, X } from "lucide-react";
import { FLEX_H, FLEX_W, flexFileName, flexShareText, renderFlexCard, xIntentUrl, type FlexCardSpec } from "../lib/flexCard";

type Notice = { kind: "ok" | "err"; text: string } | null;

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
}

/**
 * The X flex card: live 1200×675 canvas preview + Download PNG, Copy Image and Post on X.
 * Native <dialog> (showModal) gives the focus trap, Escape and the backdrop.
 */
export function FlexCardModal({ spec, onClose }: { spec: FlexCardSpec; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    const opener = document.activeElement as HTMLElement | null;
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    let live = true;
    setReady(false);
    const c = canvasRef.current;
    if (!c) return;
    void renderFlexCard(c, spec).then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [spec]);

  const download = async () => {
    const c = canvasRef.current;
    if (!c) return;
    const blob = await canvasBlob(c);
    if (!blob) return setNotice({ kind: "err", text: "Couldn't export the image in this browser." });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = flexFileName(spec);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4_000);
    setNotice({ kind: "ok", text: "PNG saved. Attach it to your post on X." });
  };

  const copyImage = async () => {
    const c = canvasRef.current;
    if (!c) return;
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("unsupported");
      // pass the promise so Safari keeps the user-gesture permission
      await navigator.clipboard.write([new ClipboardItem({ "image/png": canvasBlob(c).then((b) => b ?? Promise.reject()) })]);
      setNotice({ kind: "ok", text: "Image copied. Paste it into your post on X." });
    } catch {
      setNotice({ kind: "err", text: "This browser can't copy images. Use Download PNG instead." });
    }
  };

  const btn =
    "hx-press inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border px-4 text-[14px] font-semibold disabled:opacity-50 sm:min-h-10";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="flex-card-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialogRef.current?.close();
      }}
      className="m-auto w-[min(920px,calc(100vw-24px))] max-w-none rounded-[16px] border border-line-strong bg-raised p-0 text-fg shadow-[0_30px_80px_-20px_rgba(0,0,0,0.95)] backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="flex-card-title" className="text-[17px] font-semibold">
              {spec.kind === "rank" ? "Share your Flex Card" : "Share your Pick Flex Card"}
            </h2>
            <p className="mt-0.5 text-[13px] text-fg-muted">
              1200×675 PNG for X. Download or copy it, then attach it to your post.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close flex card"
            className="-mr-1.5 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-[8px] text-fg-muted hover:bg-surface hover:text-fg"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="relative mt-3 overflow-hidden rounded-[12px] border border-line bg-ground">
          <canvas
            ref={canvasRef}
            width={FLEX_W}
            height={FLEX_H}
            role="img"
            aria-label={flexShareText(spec)}
            className={`block aspect-[16/9] h-auto w-full transition-opacity ${ready ? "opacity-100" : "opacity-0"}`}
          />
          {!ready && <div aria-hidden className="skeleton absolute inset-0" />}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button type="button" onClick={download} disabled={!ready} className={`${btn} border-line bg-well text-fg hover:border-line-strong`}>
            <Download size={16} aria-hidden /> Download PNG
          </button>
          <button type="button" onClick={copyImage} disabled={!ready} className={`${btn} border-line bg-well text-fg hover:border-line-strong`}>
            <Copy size={16} aria-hidden /> Copy Image
          </button>
          <a
            href={xIntentUrl(flexShareText(spec))}
            target="_blank"
            rel="noopener noreferrer"
            className={`${btn} btn-electric border-transparent`}
          >
            Post on X ↗
          </a>
        </div>
        <p
          role="status"
          className={`mt-2 min-h-5 text-[12.5px] ${notice?.kind === "err" ? "text-warn" : notice ? "text-yes" : "text-fg-faint"}`}
        >
          {notice?.text ?? "X can't attach images from a link: download or copy the card first."}
        </p>
      </div>
    </dialog>
  );
}
