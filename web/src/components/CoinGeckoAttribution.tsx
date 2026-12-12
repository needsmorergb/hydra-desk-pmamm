/** "Data by CoinGecko API", required on every screen that shows CoinGecko data. */
export function CoinGeckoAttribution({ className = "" }: { className?: string }) {
  return (
    <p className={`text-[12px] text-fg-faint ${className}`}>
      Data by{" "}
      <a
        href="https://www.coingecko.com/en/api"
        target="_blank"
        rel="noopener noreferrer"
        className="text-fg-muted underline decoration-line-strong underline-offset-2 hover:text-fg"
      >
        CoinGecko API
      </a>
    </p>
  );
}
