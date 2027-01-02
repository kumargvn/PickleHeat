// Checks one Stripe account's keys and, if they're good, writes what the live server needs to a file.
// The "Stripe account" workflow runs it. Never prints a key.
//
//   STRIPE_MODE=test|live STRIPE_SECRET_KEY=… STRIPE_WEBHOOK_SECRET=… bun run scripts/stripe.ts [out.json]
import { StripeConnectProvider } from "../src/adapters/payments";

const fail = (msg: string): never => { console.log(`::error::${msg}`); process.exit(1); };
const env = (k: string) => (process.env[k] ?? "").trim();
const mode = env("STRIPE_MODE"), key = env("STRIPE_SECRET_KEY"), hook = env("STRIPE_WEBHOOK_SECRET");
const api = env("PICKLEHEAT_API") || "https://pickleheat-api.ramkumar-gudivada.workers.dev";
const out: Record<string, string> = { STRIPE_MODE: mode };

if (!["test", "live", "off"].includes(mode)) fail("Pick test, live or off.");

// PickleHeat's share of each paid entry. Left empty, the current setting stays.
const percent = env("FEE_PERCENT"), cents = env("FEE_CENTS");
if (percent) { if (!(Number(percent) >= 0 && Number(percent) <= 50)) fail("The fee percentage must be between 0 and 50."); out.PLATFORM_FEE_BPS = String(Math.round(Number(percent) * 100)); }
if (cents) { if (!/^\d{1,4}$/.test(cents)) fail("The fixed fee must be a whole number of cents."); out.PLATFORM_FEE_FIXED_CENTS = cents; }

if (mode !== "off") {
  const M = mode.toUpperCase();
  if (!key) fail(`Add the repository secret STRIPE_${M}_SECRET_KEY first.`);
  if (!hook) fail(`Add the repository secret STRIPE_${M}_WEBHOOK_SECRET first.`);
  if (!new RegExp(`^(sk|rk)_${mode}_`).test(key)) fail(`STRIPE_${M}_SECRET_KEY must start with sk_${mode}_ or rk_${mode}_. The key in it is a different kind.`);
  if (!hook.split(",").every((h) => h.trim().startsWith("whsec_"))) fail(`STRIPE_${M}_WEBHOOK_SECRET must start with whsec_. It's the webhook's signing secret, not an API key.`);

  const get = async (path: string) => {
    const r = await fetch(`https://api.stripe.com/v1${path}`, { headers: { authorization: `Bearer ${key}` } });
    return { ok: r.ok, status: r.status, body: (await r.json()) as any };
  };
  const me = await get("/account");
  if (!me.ok) fail(`Stripe refused the key: ${me.body?.error?.message ?? me.status}`);
  out.STRIPE_ACCOUNT_ID = me.body.id;
  console.log(`PASS  key works: ${me.body.settings?.dashboard?.display_name || "Stripe account"} (${me.body.id}), ${mode}`);
  if (mode === "live" && !me.body.charges_enabled) fail("This Stripe account can't take live payments yet. Finish activating it in the Stripe dashboard.");

  const connected = await get("/accounts?limit=1");
  if (!connected.ok) fail(`Connect isn't ready on this account: ${connected.body?.error?.message ?? connected.status}`);

  const url = `${api}/v1/webhooks/payments`;
  const hooks = await get("/webhook_endpoints?limit=100");
  const mine = (hooks.body?.data ?? []).filter((w: any) => w.url === url && w.status === "enabled");
  const wanted = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"]; // from connected accounts: players pay the organizer's own account
  const missing = wanted.filter((e) => !mine.some((w: any) => w.enabled_events.includes(e) || w.enabled_events.includes("*")));
  if (!hooks.ok) console.log("::warning::Couldn't list the webhooks with this key, so check by hand that one points to " + url);
  else if (!mine.length) fail(`No active webhook points to ${url}. Add it in Stripe first.`);
  else if (mine.every((w: any) => w.application == null)) console.log("::warning::Make sure the webhook listens to events from Connected accounts, not Your account. Otherwise payments are only confirmed when the player returns from Stripe.");
  else if (missing.length) fail(`The webhook is missing these events: ${missing.join(", ")}`);
  else console.log("PASS  webhook points to PickleHeat with the right events");

  // In test mode, go through an organizer's payout setup as far as it runs without a person.
  if (mode === "test") {
    const p = new StripeConnectProvider(key, hook, me.body.id);
    let id = "";
    try {
      id = await p.createAccount({ id: `check-${Date.now()}`, name: "PickleHeat check", email: "stripe-check@thepickleheat.com" } as any);
      console.log("PASS  an organizer account can be created");
      await p.onboardingLink(id, "https://thepickleheat.com/app/#/payouts?status=done", "https://thepickleheat.com/app/#/payouts?status=retry");
      console.log("PASS  the payout setup page opens");
      const s = await p.accountStatus(id);
      console.log(`PASS  payout status can be read (ready: ${s.chargesEnabled}, as expected before setup)`);
    } catch (e) {
      fail(`Organizer payout setup doesn't work on this account: ${(e as Error).message}`);
    } finally {
      if (id) await fetch(`https://api.stripe.com/v1/accounts/${id}`, { method: "DELETE", headers: { authorization: `Bearer ${key}` } });
    }
  }
  Object.assign(out, { STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: hook });
}

const file = process.argv[2];
if (file) await Bun.write(file, JSON.stringify(out));
console.log(mode === "off" ? "Payments will be switched off. Free events keep working." : `Ready to use ${mode} payments.`);
