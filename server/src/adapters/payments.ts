// Payment adapters.
//
// StripeConnectProvider: Stripe Connect "direct charges". Each organizer connects their own Stripe
// account, players pay that account, and the organizer covers Stripe's card fee. PickleHeat's own fee,
// if any, is split off by Stripe. Uses Stripe's REST API directly (no SDK) so it runs anywhere.
//
// MockPaymentProvider: same behaviour without real money, for demo mode and tests.

import { platformFetch } from "./fetch";
import type { CheckoutRequest, PaymentEvent, PaymentProvider, PayoutAccount, User } from "../ports";
import { HttpError } from "../http";
import { hmacHex, safeEqual } from "./crypto";

const STRIPE_API = "https://api.stripe.com/v1";
const STRIPE_V2_VERSION = "2026-01-28.clover";

const payoutStatus = (a: any) => ({ chargesEnabled: !!a.charges_enabled, payoutsEnabled: !!a.payouts_enabled, detailsSubmitted: !!a.details_submitted });

/** Encodes nested objects the way Stripe's form API expects: a[b][c]=v. */
export function stripeForm(obj: Record<string, unknown>, prefix = ""): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (typeof item === "object" && item !== null) parts.push(stripeForm(item as Record<string, unknown>, `${key}[${i}]`));
        else parts.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      parts.push(stripeForm(v as Record<string, unknown>, key));
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.filter(Boolean).join("&");
}

export class StripeConnectProvider implements PaymentProvider {
  readonly name = "stripe";
  readonly enabled = true;
  readonly account: string;
  private webhookSecrets: string[];

  /** accountId: PickleHeat's own Stripe account. webhookSecret: one signing secret, or several separated by commas. */
  constructor(private secretKey: string, webhookSecret: string, accountId = "", private fetchFn: typeof fetch = platformFetch) {
    this.account = `${accountId || "stripe"}:${/^(sk|rk)_live_/.test(secretKey) ? "live" : "test"}`;
    this.webhookSecrets = webhookSecret.split(",").map((s) => s.trim()).filter(Boolean);
  }

  private async call(method: "GET" | "POST", path: string, params?: Record<string, unknown>, idempotencyKey?: string, onAccount?: string): Promise<any> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.secretKey}` };
    if (onAccount) headers["stripe-account"] = onAccount; // act on the organizer's account
    if (method === "POST") headers["content-type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    const res = await this.fetchFn(STRIPE_API + path, { method, headers, body: method === "POST" && params ? stripeForm(params) : undefined });
    const body = (await res.json()) as any;
    if (!res.ok) throw new Error(`Stripe ${path}: ${body?.error?.message ?? res.status}`);
    return body;
  }

  /** Newer parts of Stripe's API take JSON and a fixed version. */
  private async callV2(path: string, body: unknown, idempotencyKey?: string): Promise<any> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.secretKey}`, "content-type": "application/json", "stripe-version": STRIPE_V2_VERSION };
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    const res = await this.fetchFn(`https://api.stripe.com/v2${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const out = (await res.json()) as any;
    if (!res.ok) throw new Error(`Stripe ${path}: ${out?.error?.message ?? res.status}`);
    return out;
  }

  /**
   * The organizer's own Stripe account. Players' cards are charged on it, Stripe takes its card fee from it,
   * and refunds and disputes are settled from it. PickleHeat only receives its own fee.
   */
  async createAccount(user: User): Promise<string> {
    if (!user.email) throw new HttpError(409, "Add an email address to your profile before connecting Stripe", "email_required");
    const a = await this.callV2("/core/accounts", {
      contact_email: user.email,
      display_name: user.name || "PickleHeat organizer",
      dashboard: "full",
      identity: { country: "us" },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      defaults: { currency: "usd", responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
      metadata: { pickleheat_user_id: user.id },
    }, `organizer-${user.id}`);
    return a.id as string;
  }

  async onboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<string> {
    const l = await this.callV2("/core/account_links", {
      account: accountId,
      use_case: { type: "account_onboarding", account_onboarding: { configurations: ["merchant"], return_url: returnUrl, refresh_url: refreshUrl } },
    });
    return l.url as string;
  }

  async accountStatus(accountId: string) {
    return payoutStatus(await this.call("GET", `/accounts/${encodeURIComponent(accountId)}`));
  }

  /** Organizers sign in to Stripe themselves: it's their account. */
  async dashboardLink(): Promise<string> {
    return "https://dashboard.stripe.com/";
  }

  async createCheckout(req: CheckoutRequest): Promise<{ id: string; url: string }> {
    const s = await this.call("POST", "/checkout/sessions", {
      mode: "payment",
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
      customer_email: req.customerEmail ?? undefined,
      line_items: [{ quantity: 1, price_data: { currency: req.currency, unit_amount: req.amountCents, product_data: { name: req.description } } }],
      payment_intent_data: { application_fee_amount: req.applicationFeeCents || undefined, metadata: req.metadata },
      metadata: req.metadata,
    }, `checkout-${req.metadata.entry_id ?? ""}-${req.metadata.payment_id ?? ""}`, req.destinationAccountId);
    return { id: s.id as string, url: s.url as string };
  }

  async checkoutPaid(checkoutSessionId: string, accountId?: string): Promise<boolean> {
    return (await this.call("GET", `/checkout/sessions/${encodeURIComponent(checkoutSessionId)}`, undefined, undefined, accountId)).payment_status === "paid";
  }

  async refund(checkoutSessionId: string, accountId?: string, amountCents?: number): Promise<void> {
    const s = await this.call("GET", `/checkout/sessions/${encodeURIComponent(checkoutSessionId)}`, undefined, undefined, accountId);
    if (!s.payment_intent) throw new Error("Nothing to refund: payment not completed");
    // No amount: the player gets everything back. PickleHeat's fee goes back in proportion; Stripe keeps its card fee.
    await this.call("POST", "/refunds", { payment_intent: s.payment_intent, amount: amountCents, refund_application_fee: true }, `refund-${checkoutSessionId}`, accountId);
  }

  async parseWebhook(rawBody: string, signatureHeader: string | null): Promise<PaymentEvent | null> {
    if (!signatureHeader) throw new Error("Missing Stripe-Signature");
    const parts = Object.fromEntries(signatureHeader.split(",").map((kv) => kv.split("=") as [string, string]));
    const t = parts.t;
    const v1 = signatureHeader.split(",").filter((kv) => kv.startsWith("v1=")).map((kv) => kv.slice(3));
    if (!t || v1.length === 0) throw new Error("Malformed Stripe-Signature");
    if (Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new Error("Stale Stripe webhook");
    const expected = await Promise.all(this.webhookSecrets.map((k) => hmacHex(k, `${t}.${rawBody}`)));
    if (!v1.some((s) => expected.some((e) => safeEqual(s, e)))) throw new Error("Bad Stripe signature");
    const ev = JSON.parse(rawBody) as { type: string; data: { object: any } };
    const o = ev.data.object;
    switch (ev.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        return o.payment_status === "paid" ? { type: "checkout_paid", providerRef: o.id } : null;
      case "checkout.session.expired":
      case "checkout.session.async_payment_failed":
        return { type: "checkout_failed", providerRef: o.id };
      case "account.updated":
        return { type: "account_updated", providerAccountId: o.id, ...payoutStatus(o) };
      default:
        return null;
    }
  }
}

/** The live site before Stripe is set up, or while it's switched off. Free events are unaffected. */
export class PaymentsOff implements PaymentProvider {
  readonly name = "off";
  readonly account = "off";
  readonly enabled = false;
  private no(): never {
    throw new HttpError(409, "Entry fees aren't available on PickleHeat yet", "payments_off");
  }
  async createAccount(): Promise<string> { return this.no(); }
  async onboardingLink(): Promise<string> { return this.no(); }
  async accountStatus() { return { chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false }; }
  async dashboardLink(): Promise<string> { return this.no(); }
  async createCheckout(): Promise<{ id: string; url: string }> { return this.no(); }
  async refund(): Promise<void> { return this.no(); }
  async checkoutPaid(): Promise<boolean> { return false; }
  async parseWebhook(): Promise<PaymentEvent | null> { return null; }
}

/** No real money. Checkout "URLs" point at the API's own mock pay page, which marks the payment paid. */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock";
  readonly account = "mock";
  readonly enabled = true;
  accounts = new Map<string, Pick<PayoutAccount, "chargesEnabled" | "payoutsEnabled" | "detailsSubmitted">>();
  sessions = new Map<string, CheckoutRequest>();
  refunded: string[] = [];
  private n = 0;

  constructor(private publicBaseUrl: string) {}

  async createAccount(user: User): Promise<string> {
    const id = `acct_mock_${user.id}`;
    this.accounts.set(id, { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true });
    return id;
  }
  async onboardingLink(_accountId: string, returnUrl: string): Promise<string> {
    return returnUrl;
  }
  async accountStatus(accountId: string) {
    return this.accounts.get(accountId) ?? { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true };
  }
  async dashboardLink(): Promise<string> {
    return `${this.publicBaseUrl}/v1/health`;
  }
  async createCheckout(req: CheckoutRequest): Promise<{ id: string; url: string }> {
    const id = `cs_mock_${++this.n}_${req.metadata.entry_id ?? ""}`;
    this.sessions.set(id, req);
    return { id, url: `${this.publicBaseUrl}/v1/payments/mock-pay?session=${encodeURIComponent(id)}` };
  }
  async refund(ref: string): Promise<void> {
    this.refunded.push(ref);
  }
  async checkoutPaid(): Promise<boolean> {
    return false;
  }
  async parseWebhook(rawBody: string): Promise<PaymentEvent | null> {
    return JSON.parse(rawBody) as PaymentEvent;
  }
}
