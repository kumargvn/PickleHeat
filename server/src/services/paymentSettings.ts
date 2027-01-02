// How an organizer takes entry fees: online by card (their own Stripe account), paid to them directly
// (Venmo, Zelle, cash at the court), or both. One setting per organizer, used by all their paid events.

import { db } from "../db";
import { HttpError, optStr } from "../http";
import type { Deps, PaymentSettings, PayoutAccount } from "../ports";
import { payoutFor, refreshPayout } from "./payouts";

export async function settingsFor(deps: Deps, userId: string): Promise<PaymentSettings> {
  return (await db(deps).paymentSettings.get(userId)) ?? { id: userId, card: true, direct: false, directNote: "", refundPolicy: "", keepCardFee: false };
}

export async function saveSettings(deps: Deps, userId: string, b: any): Promise<PaymentSettings> {
  const next: PaymentSettings = {
    id: userId, card: b.card === true, direct: b.direct === true,
    directNote: optStr(b.directNote, "directNote", 300) ?? "", refundPolicy: optStr(b.refundPolicy, "refundPolicy", 500) ?? "", keepCardFee: b.keepCardFee === true,
  };
  if (next.direct && !next.directNote) throw new HttpError(422, "Tell players how to pay you, for example your Venmo name", "invalid");
  await db(deps).paymentSettings.put(next);
  return next;
}

export interface WaysToPay {
  /** The organizer's Stripe account, when it can take cards. */
  card: PayoutAccount | null;
  /** How to pay the organizer directly. */
  direct: string | null;
  refundPolicy: string;
  keepCardFee: boolean;
}

/** Stripe's standard US card price, 2.9% + 30¢. Stripe keeps it when a payment is refunded. */
export const cardFeeCents = (amountCents: number) => Math.round(amountCents * 0.029) + 30;

/** What players can use right now. `check` asks Stripe again when the card side isn't ready yet. */
export async function waysToPay(deps: Deps, organizerId: string, check = false): Promise<WaysToPay> {
  const s = await settingsFor(deps, organizerId);
  let card = s.card && deps.payments.enabled ? await payoutFor(deps, organizerId) : null;
  if (card && !card.chargesEnabled && check) card = await refreshPayout(deps, card);
  return { card: card?.chargesEnabled ? card : null, direct: s.direct && s.directNote ? s.directNote : null, refundPolicy: s.refundPolicy, keepCardFee: s.keepCardFee };
}

/** Stops before a player is held a spot that nobody can take the money for. */
export async function requireWayToPay(deps: Deps, organizerId: string, message: string): Promise<WaysToPay> {
  const w = await waysToPay(deps, organizerId, true);
  if (w.card || w.direct) return w;
  throw new HttpError(409, message, "payouts_required");
}
