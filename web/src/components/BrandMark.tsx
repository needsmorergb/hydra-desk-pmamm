/**
 * HYDRA / pm-AMM crest: a hexagon holding a Gaussian (normal-CDF) curve,
 * the shape the pm-AMM prices along. Two brand blues only. The same
 * geometry is inlined as the favicon in index.html.
 */
export function BrandMark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      role="img"
      aria-label="HYDRA pm-AMM"
    >
      <path
        d="M16 2.5 27.7 9.25v13.5L16 29.5 4.3 22.75V9.25L16 2.5Z"
        stroke="#4BA1E4"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="rgba(75,161,228,0.08)"
      />
      <path
        d="M7.5 21.5c2.6 0 3.6-.4 5-3.6 1.1-2.6 1.9-7.4 3.5-7.4s2.4 4.8 3.5 7.4c1.4 3.2 2.4 3.6 5 3.6"
        stroke="#A6D2F9"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M16 10.5v11" stroke="#4BA1E4" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="1.6 1.8" />
    </svg>
  );
}
