import { PublicKey } from "@solana/web3.js";
import path from "node:path";

const env = (k: string, d: string) => (process.env[k] && process.env[k]!.length > 0 ? process.env[k]! : d);
const num = (k: string, d: number) => Number(env(k, String(d)));

export const ROOT = path.resolve(__dirname, "..");

export const cfg = {
  /** Devnet only. Any devnet RPC works (Helius, OrbitFlare, public). */
  rpcUrl: env("RPC_URL", "https://api.devnet.solana.com"),
  programId: new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  /** Hydra Devnet mUSDC (6 decimals). */
  usdcMint: new PublicKey(env("USDC_MINT", "EEBWme4Taava4AMnn3npvv2DzF2rkE8taVmvW9eva8G3")),
  /** Hydra's self-hosted devnet faucet. */
  faucetUrl: env("FAUCET_URL", "https://backend.hydraswarm.si/api/public/pm-race/faucet"),
  keypairPath: env("KEYPAIR", path.join(ROOT, "..", "keys", "agent.json")),
  dataDir: path.join(ROOT, "data"),

  // market creation
  marketMinutes: num("MARKET_MINUTES", 60),
  seedUsdc: num("SEED_USDC", 100),
  /** Strike offset from spot, in percent. 0 = at-the-money. */
  strikeOffsetPct: num("STRIKE_OFFSET_PCT", 0),

  // fair value model
  /** Annualised SOL volatility used by the fair-value model. Logged with every decision. */
  sigmaAnnual: num("SIGMA_ANNUAL", 0.7),

  // cage (hard limits; the decision function cannot exceed them)
  maxTradeUsdc: num("MAX_TRADE_USDC", 10),
  maxOpenUsdcPerMarket: num("MAX_OPEN_USDC_PER_MARKET", 30),
  minPrice: 0.02,
  maxPrice: 0.98,
  slippageBps: num("SLIPPAGE_BPS", 100),
  /** Edge needed beyond the 2% fee before trading. */
  edgeMargin: num("EDGE_MARGIN", 0.02),
  /** Don't trade in the last N seconds (resolution risk). */
  noTradeLastSecs: num("NO_TRADE_LAST_SECS", 60),

  loopSecs: num("LOOP_SECS", 30),

  // optional LLM proposer (OpenAI-compatible)
  llm: {
    baseUrl: process.env.OPENAI_BASE_URL ?? "",
    apiKey: process.env.OPENAI_API_KEY ?? "",
    model: process.env.MODEL ?? "",
  },
};

export const FEE = 0.02;
