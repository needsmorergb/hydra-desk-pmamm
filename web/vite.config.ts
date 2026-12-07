import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  // one copy of the Solana libs, or PublicKey instanceof checks break
  resolve: { dedupe: ["@solana/web3.js", "@anchor-lang/core", "@solana/spl-token", "buffer"] },
  define: { "process.env": {} },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  server: { fs: { allow: [".."] } },
});
