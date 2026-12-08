/**
 * The official HYDRA chrome crest (copied from hydra-web `public/brand/`).
 * Relative `./brand/` path because vite.config.ts builds with `base: "./"`.
 * The PNG sits on a black tile; `mix-blend-mode: screen` drops that tile
 * into the obsidian ground so only the chrome shows.
 */
export function BrandMark({ size = 24, className = "", alt = "HYDRA" }: { size?: number; className?: string; alt?: string }) {
  return (
    <img
      src="./brand/crest-96.png"
      width={size}
      height={size}
      alt={alt}
      decoding="async"
      className={`shrink-0 select-none mix-blend-screen [mask-image:radial-gradient(circle,#000_58%,transparent_72%)] ${className}`}
      draggable={false}
    />
  );
}
