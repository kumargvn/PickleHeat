// DUPR setup. Bun reads the keys from server/.env. Nothing here prints them.
//   bun run dupr:check                                      do the keys work?
//   bun run dupr:webhook https://<api>/v1/webhooks/dupr     one-time webhook registration
import { DuprHttpProvider } from "../src/adapters/dupr";

const [cmd, url] = process.argv.slice(2);
const { DUPR_ENV, DUPR_CLIENT_KEY, DUPR_CLIENT_SECRET } = process.env;
if (!DUPR_CLIENT_KEY || !DUPR_CLIENT_SECRET) {
  console.error("Set DUPR_CLIENT_KEY and DUPR_CLIENT_SECRET in server/.env first (see .env.example).");
  process.exit(1);
}
const env = DUPR_ENV === "production" ? "production" : "uat";
const dupr = new DuprHttpProvider({ env, clientKey: DUPR_CLIENT_KEY.trim(), clientSecret: DUPR_CLIENT_SECRET.trim() });
try {
  if (cmd === "webhook") {
    if (!url?.startsWith("https://")) throw new Error("Give the full https:// webhook address");
    await dupr.registerWebhook(url);
    console.log(`Webhook registered with DUPR ${env}: ${url}`);
  } else {
    await dupr.checkKeys();
    console.log(`DUPR ${env} accepted the keys.`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
