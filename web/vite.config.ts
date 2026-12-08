import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  // one copy of the Solana libs, or PublicKey instanceof checks break
  resolve: { dedupe: ["@solana/web3.js", "@anchor-lang/core", "@solana/spl-token", "buffer", "react", "react-dom"] },
  define: { "process.env": {} },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  server: { fs: { allow: [".."] } },
});
