import "dotenv/config";
import { createApp } from "./app.js";

const PORT = Number(process.env.PORT || 8787);
const config = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT,
  NETWORK: process.env.STELLAR_NETWORK || "TESTNET",
  NETWORK_PASSPHRASE: process.env.NETWORK_PASSPHRASE || undefined,
  SOROBAN_RPC_URL: process.env.SOROBAN_RPC_URL || undefined,
  ESCROW_CONTRACT_ID: process.env.ESCROW_CONTRACT_ID || undefined,
  EXPECTED_TOKEN: process.env.EXPECTED_TOKEN || undefined,
  HOME_DOMAIN: process.env.HOME_DOMAIN || "localhost",
  WEB_AUTH_DOMAIN: process.env.WEB_AUTH_DOMAIN || "localhost",
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000").split(",").map(s=>s.trim()).filter(Boolean),
  CHALLENGE_TTL_SECONDS: Math.min(300, Math.max(60, Number(process.env.CHALLENGE_TTL_SECONDS || 300))),
  SERVER_SIGNING_SECRET: process.env.SERVER_SIGNING_SECRET,
  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
};

const app = createApp(config);
app.listen(PORT, () => {
  console.log(`Auth server listening on ${PORT} (${config.NETWORK})`);
});
