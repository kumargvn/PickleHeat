// Which payout account an organizer uses with the Stripe account PickleHeat runs on right now.
//
// An organizer's payout account belongs to one Stripe account. When PickleHeat switches to another one
// (or between test and live), the old link is kept aside and the organizer sets up payouts once more.
// Switching back picks the earlier link up again.

import { db } from "../db";
import { HttpError } from "../http";
import type { Deps, Payment, PayoutAccount, User } from "../ports";

const owner = (row: { platform?: string; provider: string }) => row.platform ?? row.provider;

export async function payoutFor(deps: Deps, userId: string): Promise<PayoutAccount | null> {
  const row = await db(deps).payouts.get(userId);
  if (!row) return null;
  if (owner(row) === deps.payments.account) return row;
  const earlier = row.others?.[deps.payments.account];
  if (!earlier) return null;
  return switchTo(deps, row, earlier);
}

async function switchTo(deps: Deps, row: PayoutAccount, providerAccountId: string): Promise<PayoutAccount> {
  const next: PayoutAccount = {
    id: row.id, userId: row.userId, provider: deps.payments.name, platform: deps.payments.account, providerAccountId,
    others: { ...row.others, [owner(row)]: row.providerAccountId },
    chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false,
  };
  await db(deps).payouts.put(next);
  return next;
}

/** The organizer's payout account, created on first use. */
export async function ensurePayout(deps: Deps, user: User): Promise<PayoutAccount> {
  const have = await payoutFor(deps, user.id);
  if (have) return have;
  const id = await deps.payments.createAccount(user);
  const row = await db(deps).payouts.get(user.id);
  if (row) return switchTo(deps, row, id);
  const acct: PayoutAccount = { id: user.id, userId: user.id, provider: deps.payments.name, platform: deps.payments.account, providerAccountId: id, chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false };
  await db(deps).payouts.put(acct);
  return acct;
}

/** Asks Stripe whether the organizer can be paid, and remembers the answer. */
export async function refreshPayout(deps: Deps, acct: PayoutAccount): Promise<PayoutAccount> {
  const next = { ...acct, ...(await deps.payments.accountStatus(acct.providerAccountId)) };
  await db(deps).payouts.put(next);
  return next;
}

/** Stops before anyone is charged or held a spot when the organizer can't be paid. */
export async function requirePayout(deps: Deps, organizerId: string): Promise<PayoutAccount> {
  if (!deps.payments.enabled) throw new HttpError(409, "Entry fees aren't available on PickleHeat yet", "payments_off");
  const acct = await payoutFor(deps, organizerId);
  if (!acct || !(acct.chargesEnabled || (await refreshPayout(deps, acct)).chargesEnabled)) throw new HttpError(409, "The organizer hasn't finished setting up payouts yet", "payouts_required");
  return acct;
}

/** A payment can only be refunded through the Stripe account that took it. */
export function requireSamePlatform(deps: Deps, p: Payment): void {
  if (owner(p) === deps.payments.account) return;
  throw new HttpError(409, "This entry was paid through a different Stripe account. Refund it in that account's Stripe dashboard, then remove the player.", "other_stripe_account");
}
