// Changing PickleHeat's Stripe account: links and payments stay with the account they were made on.
import { beforeAll, expect, test } from "bun:test";
import { handle } from "../src/app";
import { buildDeps } from "../src/deps";
import { MemoryStore } from "../src/adapters/memoryStore";
import { MockPaymentProvider, PaymentsOff, StripeConnectProvider } from "../src/adapters/payments";
import { hmacHex } from "../src/adapters/crypto";
import { db } from "../src/db";
import { platformFee } from "../src/services/events";
import type { Deps, PaymentProvider } from "../src/ports";

const ENV = { PUBLIC_BASE_URL: "http://api.test", WEB_APP_URL: "http://web.test/app/", JWT_SECRET: "x".repeat(40) };
let deps: Deps;
const token: Record<string, string> = {};
async function call(method: string, path: string, who: string, body?: unknown) {
  const res = await handle(new Request("http://api.test" + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token[who]}` }, body: body ? JSON.stringify(body) : undefined }), deps);
  return { status: res.status, body: JSON.parse(await res.text()) };
}
/** Stand-in payments that claim to be another Stripe account. */
function account(name: string, prefix: string): PaymentProvider {
  const p = new MockPaymentProvider("http://api.test");
  const create = p.createAccount.bind(p);
  p.createAccount = async (u) => (await create(u)).replace("acct_mock", prefix);
  return Object.assign(p, { account: name });
}
const A = account("acct_A:test", "acct_a"), B = account("acct_B:live", "acct_b");
const status = async () => (await call("GET", "/v1/payouts/status", "org")).body;
const linked = async () => (await db(deps).payouts.find({}))[0]!.providerAccountId;

beforeAll(async () => {
  deps = buildDeps({ ...ENV, ALLOW_DEV_AUTH: "true" }, new MemoryStore());
  for (const who of ["org", "ann", "bo"]) {
    token[who] = (await (await handle(new Request("http://api.test/v1/auth/apple", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identityToken: `dev:${who}`, name: who }) }), deps)).json() as any).token;
    const t = new URL((await call("POST", "/v1/dupr/connect-session", who, { client: "app" })).body.url).searchParams.get("t")!;
    token.link = t;
    await call("POST", "/v1/dupr/link", "link", { userToken: `mock-${who}`, refreshToken: "r" });
  }
});

test("switching Stripe accounts", async () => {
  deps.payments = A;
  expect(await status()).toMatchObject({ linked: false, ready: false, available: true });
  await call("POST", "/v1/payouts/onboard", "org");
  expect(await status()).toMatchObject({ linked: true, ready: true });
  const onA = await linked();
  expect(onA).toStartWith("acct_a_");

  const ev = (await call("POST", "/v1/events", "org", { kind: "league", style: "flex_ladder", format: "doubles", name: "Paid Climb", startDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), weeks: 1, capacity: 8, state: "TX", feeCents: 2000 })).body.event;
  expect((await call("POST", `/v1/events/${ev.id}/publish`, "org")).status).toBe(200);
  const entry = (await call("POST", `/v1/events/${ev.id}/register`, "ann", {})).body.entry;
  expect((await call("POST", `/v1/demo/pay/${entry.id}`, "ann")).body.entry.status).toBe("confirmed");

  // Another account: the organizer's old link isn't used, and nobody is charged until it's set up again.
  deps.payments = B;
  expect(await status()).toMatchObject({ linked: false, ready: false });
  expect((await call("GET", "/v1/me", "org")).body.payouts).toEqual({ linked: false, ready: false });
  const blocked = await call("POST", `/v1/events/${ev.id}/register`, "bo", {});
  expect([blocked.status, blocked.body.code]).toEqual([409, "payouts_required"]);
  expect((await db(deps).entries.find({ eventId: ev.id })).length).toBe(1); // no half-finished entry
  const refund = await call("POST", `/v1/events/${ev.id}/entries/${entry.id}/refund`, "org");
  expect([refund.status, refund.body.code]).toEqual([409, "other_stripe_account"]);
  await call("POST", "/v1/payouts/onboard", "org");
  expect(await linked()).toStartWith("acct_b_");

  // Back again: the first link returns without setting up twice, and the refund works.
  deps.payments = A;
  expect(await status()).toMatchObject({ linked: true, ready: true });
  expect(await linked()).toBe(onA);
  expect((await call("POST", `/v1/events/${ev.id}/entries/${entry.id}/refund`, "org")).body.entry.status).toBe("refunded");

  // Off: nothing paid opens or registers.
  deps.payments = new PaymentsOff();
  expect(await status()).toMatchObject({ linked: false, ready: false, available: false });
  expect((await call("POST", "/v1/payouts/onboard", "org")).body.code).toBe("payments_off");
  expect((await call("POST", `/v1/events/${ev.id}/register`, "bo", {})).body.code).toBe("payouts_required");
});

test("which payments the server uses", () => {
  const live = (e: object) => buildDeps({ ...ENV, ...e }, new MemoryStore()).payments;
  expect(live({}).name).toBe("off"); // never the stand-in on the live site
  const keys = { STRIPE_SECRET_KEY: "sk_live_x", STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_ACCOUNT_ID: "acct_1" };
  expect(live({ ...keys, STRIPE_MODE: "live" }).account).toBe("acct_1:live");
  expect(live({ ...keys, STRIPE_SECRET_KEY: "rk_test_x" }).account).toBe("acct_1:test");
  expect(live({ ...keys, STRIPE_MODE: "off" }).name).toBe("off");
});

test("PickleHeat's fee: percent plus fixed cents, never more than the entry", () => {
  const d = buildDeps({ ...ENV, PLATFORM_FEE_BPS: "290", PLATFORM_FEE_FIXED_CENTS: "30" }, new MemoryStore());
  expect([2000, 0, 20].map((c) => platformFee(d, c))).toEqual([88, 0, 19]);
});

test("organizer accounts use Stripe's current API", async () => {
  const calls: { url: string; init: any }[] = [];
  const p = new StripeConnectProvider("sk_test_x", "whsec_old, whsec_new", "acct_1", (async (url: string, init: any) => {
    calls.push({ url, init });
    return Response.json(url.includes("/v1/accounts/") ? { charges_enabled: true, payouts_enabled: true, details_submitted: true } : { id: "acct_new", url: "https://connect.stripe.com/setup" });
  }) as any);
  expect(await p.createAccount({ id: "u1", name: "Chen", email: "chen@example.com" } as any)).toBe("acct_new");
  expect(calls[0]!.url).toBe("https://api.stripe.com/v2/core/accounts");
  expect(JSON.parse(calls[0]!.init.body)).toMatchObject({ contact_email: "chen@example.com", dashboard: "full", configuration: { merchant: { capabilities: { card_payments: { requested: true } } } }, defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } } });
  expect(await p.onboardingLink("acct_new", "https://x/done", "https://x/retry")).toContain("stripe.com");
  expect(await p.accountStatus("acct_new")).toEqual({ chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true });
  await expect(p.createAccount({ id: "u2", name: "No email", email: null } as any)).rejects.toThrow("email");
  // Payments and refunds happen on the organizer's account, so they pay Stripe's card fee. No PickleHeat fee, none sent.
  calls.length = 0;
  const co = { amountCents: 2500, applicationFeeCents: 0, currency: "usd", destinationAccountId: "acct_org", description: "Climb", successUrl: "https://x", cancelUrl: "https://x", metadata: { entry_id: "e1" }, customerEmail: null };
  await p.createCheckout(co);
  await p.createCheckout({ ...co, applicationFeeCents: 100 });
  expect(calls.map((c) => c.init.headers["stripe-account"])).toEqual(["acct_org", "acct_org"]);
  expect(calls[0]!.init.body).not.toContain("application_fee_amount");
  expect(calls[1]!.init.body).toContain("application_fee_amount%5D=100");
  expect(calls[1]!.init.body).not.toContain("transfer_data");
  // Either signing secret is accepted while one is being replaced.
  const t = Math.floor(Date.now() / 1000), body = JSON.stringify({ type: "checkout.session.expired", data: { object: { id: "cs_9" } } });
  expect(await p.parseWebhook(body, `t=${t},v1=${await hmacHex("whsec_new", `${t}.${body}`)}`)).toEqual({ type: "checkout_failed", providerRef: "cs_9" });
});

test("players pay the organizer directly, and refunds can keep Stripe's card fee", async () => {
  deps.payments = new PaymentsOff(); // works without Stripe
  const save = (b: object) => call("PUT", "/v1/payouts/settings", "org", b);
  expect((await save({ direct: true })).status).toBe(422); // has to say how
  const r = await save({ card: true, direct: true, directNote: "Venmo @org <b>", refundPolicy: "Two weeks" });
  expect(r.body.settings).toMatchObject({ card: true, direct: true, directNote: "Venmo @org <b>" });
  expect((await call("GET", "/v1/me", "org")).body.payouts.ready).toBe(true);
  const make = async (name: string) => {
    const ev = (await call("POST", "/v1/events", "org", { kind: "league", style: "flex_ladder", format: "doubles", name, startDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), weeks: 1, capacity: 8, state: "TX", feeCents: 2000 })).body.event;
    expect((await call("POST", `/v1/events/${ev.id}/publish`, "org")).status).toBe(200);
    return ev.id as string;
  };
  const id = await make("Direct Climb");
  const reg = (await call("POST", `/v1/events/${id}/register?client=web`, "ann", {})).body;
  expect([reg.entry.status, reg.checkoutUrl]).toEqual(["pending_payment", null]);
  const pay = (await call("GET", `/v1/entries/${reg.entry.id}/payment`, "ann")).body;
  expect(pay).toMatchObject({ amountCents: 2000, card: false, direct: "Venmo @org <b>", refundPolicy: "Two weeks" });
  expect((await call("GET", `/v1/entries/${reg.entry.id}/payment`, "bo")).status).toBe(404); // not their entry
  expect((await call("GET", `/v1/events/${id}`, "bo")).body.payment).toEqual({ card: false, direct: true, refundPolicy: "Two weeks", keepCardFee: false }); // no Venmo name
  expect((await call("POST", `/v1/events/${id}/entries/${reg.entry.id}/paid`, "ann")).status).toBe(403); // players can't confirm themselves
  expect((await call("POST", `/v1/events/${id}/entries/${reg.entry.id}/paid`, "org")).body.entry.status).toBe("confirmed");
  expect((await call("GET", `/v1/events/${id}`, "org")).body.money).toMatchObject({ collectedCents: 2000, paidEntries: 1 });
  expect((await call("POST", `/v1/events/${id}/entries/${reg.entry.id}/refund`, "org")).body.entry.status).toBe("refunded"); // Stripe not involved

  // Both ways: the website asks instead of opening checkout. A late webhook is caught when the player returns.
  const refunds: unknown[] = [];
  deps.payments = Object.assign(account("acct_C:test", "acct_c"), { refund: async (...a: unknown[]) => void refunds.push(a), checkoutPaid: async () => true });
  await call("POST", "/v1/payouts/onboard", "org");
  await save({ card: true, direct: true, directNote: "Cash", keepCardFee: true });
  const two = await make("Both Climb");
  const e2 = (await call("POST", `/v1/events/${two}/register?client=web`, "ann", {})).body;
  expect(e2.checkoutUrl).toBeNull();
  await call("POST", `/v1/entries/${e2.entry.id}/checkout`, "ann");
  expect((await call("GET", `/v1/entries/${e2.entry.id}/payment`, "ann")).body.entry.status).toBe("confirmed");
  await call("POST", `/v1/events/${two}/entries/${e2.entry.id}/refund`, "org");
  expect((refunds[0] as any[])[2]).toBe(2000 - 88);
});
