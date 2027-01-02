// Ports: the only things the API knows about the outside world.
// Each one has adapters in src/adapters. Swapping a vendor (database, payments,
// identity, DUPR, tournament feeds) means writing a new adapter, not touching routes.

import type { EventFormat, GameScore, PlayedMatch, TournamentListing } from "./domain/types";

// ---------- Storage: a small document store ----------
//
// Every entity is a JSON document with an `id`, kept in a named collection.
// `find` matches by JSON containment: {eventId: "e1"} or {playerIds: ["u1"]}.
// Postgres implements this with jsonb @>, the memory store in plain JS, so any
// database that can do the same can host PickleHeat.

export interface Doc {
  id: string;
}

export interface Collection<T extends Doc> {
  get(id: string): Promise<T | null>;
  put(doc: T): Promise<void>;
  delete(id: string): Promise<void>;
  find(match: Record<string, unknown>): Promise<T[]>;
}

export interface Store {
  collection<T extends Doc>(name: string): Collection<T>;
}

// ---------- Entities ----------

export type Gender = "m" | "f";

export interface User extends Doc {
  appleSub: string | null;
  /** Google account id, once the player has signed in with Google. Absent on older accounts. */
  googleSub?: string | null;
  /** True once the player has proved they own the email (confirmation link, password reset, Apple or Google). */
  emailVerified?: boolean;
  /** False once the player turns off emails about their games. */
  emailUpdates?: boolean;
  /** Sessions issued before this time (epoch seconds) are no longer accepted. Set when the password is reset. */
  sessionsValidFrom?: number;
  email: string | null;
  name: string;
  gender: Gender | null;
  lat: number | null;
  lng: number | null;
  maxDistanceMiles: number;
  formats: EventFormat[];
  createdAt: string;
}

/** Email + password sign-in (web). id = lower-cased email. */
export interface Credential extends Doc {
  userId: string;
  salt: string;
  hash: string;
  createdAt: string;
}

/** id = userId */
export interface DuprLink extends Doc {
  userId: string;
  duprId: string;
  duprUserId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  doublesRating: number | null;
  singlesRating: number | null;
  /** DUPR's reliability score, 0–100. */
  doublesReliability: number | null;
  singlesReliability: number | null;
  ratingUpdatedAt: string | null;
  matchesSyncedAt: string | null;
  linkedAt: string;
  /** DUPR tournament entitlements (BASIC_L1, PREMIUM_L1…) and when we asked. Good for 24 hours at most. */
  entitlements?: string[];
  entitlementsAt?: string | null;
}

/** A DUPR club membership. Only DIRECTOR and ORGANIZER may send matches for the club. */
export interface DuprClub {
  clubId: string;
  name: string;
  role: string;
}

/** id = userId */
export interface DuprHistory extends Doc {
  matches: PlayedMatch[];
}

export type ClubRole = "owner" | "admin" | "member";

export interface Club extends Doc {
  name: string;
  description: string;
  city: string;
  state: string;
  lat: number | null;
  lng: number | null;
  createdBy: string;
  createdAt: string;
}

/** id = `${clubId}:${userId}` */
export interface ClubMember extends Doc {
  clubId: string;
  userId: string;
  role: ClubRole;
  joinedAt: string;
}

export type EventKind = "league" | "tournament";
export type EventStatus = "draft" | "open" | "closed" | "in_progress" | "completed";
/**
 * How play is organised.
 * - flex_ladder ("Heat Climb"): players sign up alone; each round they're placed in heats of 4 by rank,
 *   play rotating partners, and move up or down a heat based on results.
 * - scramble ("Wildfire Mixer"): like Heat Climb, but heats are reshuffled every round with no promotion.
 * - round_robin: fixed teams, everyone plays everyone (leagues: one round per week).
 * - pools_playoffs: fixed teams, snake-seeded pools, then single-elimination playoffs.
 * - single_elim / double_elim: fixed teams, bracket only.
 */
export type EventStyle = "flex_ladder" | "scramble" | "round_robin" | "pools_playoffs" | "single_elim" | "double_elim";

export const INDIVIDUAL_STYLES: EventStyle[] = ["flex_ladder", "scramble"];

export interface PickleHeatEvent extends Doc {
  organizerId: string;
  clubId: string | null;
  kind: EventKind;
  style: EventStyle;
  name: string;
  description: string;
  format: EventFormat;
  startDate: string;
  endDate: string | null;
  /** Leagues: number of rounds (weeks). */
  weeks: number | null;
  /** Flex/scramble: days per round. */
  roundDays: number;
  /** Games in each match (flex leagues usually play 2). */
  gamesPerMatch: number;
  venue: string;
  city: string;
  state: string;
  lat: number | null;
  lng: number | null;
  minRating: number | null;
  maxRating: number | null;
  /** Teams (or players, for individual styles and singles). */
  capacity: number;
  /** Per player. Non-members when the event belongs to a club. */
  feeCents: number;
  /** Per player for club members; null = same as feeCents. */
  memberFeeCents: number | null;
  currency: string;
  requireDuprVerified: boolean;
  submitToDupr: boolean;
  /** Only DUPR+ members (PREMIUM_L1) can enter. */
  duprPlusOnly?: boolean;
  /** Results go to DUPR as this DUPR club's matches. */
  duprClubId?: string | null;
  duprClubName?: string | null;
  status: EventStatus;
  /** On the public league page that anyone can browse without an account. */
  listed?: boolean;
  /** The season before this one. Its players hear when registration opens. */
  previousId?: string | null;
  /** Flex ladder: current order of players, best first. */
  ladder: string[];
  createdAt: string;
}

export type EntryStatus = "pending_payment" | "confirmed" | "waitlisted" | "withdrawn" | "refunded";

export interface Entry extends Doc {
  eventId: string;
  playerIds: string[];
  teamName: string;
  teamRating: number | null;
  status: EntryStatus;
  /** True when the organizer added the entry (invite/import): no payment due. */
  comped: boolean;
  createdAt: string;
}

export type RoundStatus = "upcoming" | "in_progress" | "completed";

export interface RankRow {
  userId: string;
  rank: number;
  prevRank: number | null;
  fromGroup: number | null;
  nextGroup: number | null;
  wins: number;
  losses: number;
  pd: number;
  played: boolean;
}

export interface Round extends Doc {
  eventId: string;
  number: number;
  startDate: string;
  endDate: string;
  status: RoundStatus;
  /** Players who sat out because the count didn't split into groups of 4–5. */
  byes: string[];
  /** Filled when the round closes. */
  ranking: RankRow[] | null;
}

/** id = `${roundId}:${userId}` */
export interface Attendance extends Doc {
  roundId: string;
  eventId: string;
  userId: string;
  status: "confirmed" | "declined";
}

export interface PlayGroup extends Doc {
  eventId: string;
  roundId: string;
  number: number;
  playerIds: string[];
  chatId: string;
  /** When and where the heat plays, on a local clock: YYYY-MM-DDTHH:MM. */
  play?: { at: string; place: string; by: string } | null;
}

/** id = groupId:userId. When a player can play their heat. */
export interface Availability extends Doc {
  groupId: string;
  userId: string;
  slots: string[];
}

/** Open play: a one-off game with spots to fill. */
export interface Game extends Doc {
  hostId: string;
  playerIds: string[];
  /** YYYY-MM-DDTHH:MM on a local clock. */
  at: string;
  place: string;
  city: string;
  state: string;
  format: "doubles" | "mixed" | "singles";
  spots: number;
  minRating: number | null;
  maxRating: number | null;
  note: string;
  chatId: string;
  status: "open" | "cancelled";
  createdAt: string;
}

/** id = userId:blockedId */
export interface Block extends Doc {
  userId: string;
  blockedId: string;
  createdAt: string;
}

/** id = messageId:reporterId. Keeps a copy of the words, in case the message is removed. */
export interface Report extends Doc {
  messageId: string;
  chatId: string;
  reporterId: string;
  aboutId: string;
  text: string;
  reason: "abuse" | "spam" | "other";
  note: string;
  createdAt: string;
}

/** id = what the reminder was for. Keeps each one to a single send. */
export interface Reminder extends Doc {
  sentAt: string;
}

export interface SubRequest extends Doc {
  eventId: string;
  roundId: string;
  groupId: string;
  userId: string;
  status: "open" | "filled" | "cancelled";
  subUserId: string | null;
  createdAt: string;
}

export type MatchStatus = "scheduled" | "reported" | "confirmed";

export interface Line {
  label: string;
  homePlayers: string[];
  awayPlayers: string[];
  games: GameScore[];
}

export interface Slot {
  matchId: string;
  side: "home" | "away";
}

export interface Match extends Doc {
  eventId: string;
  roundId: string | null;
  groupId: string | null;
  /** Round number (league week, pool round, or bracket round). */
  round: number;
  pool: number | null;
  /** Bracket position for elimination play: W = winners, L = losers, GF = grand final. */
  bracket: { side: "W" | "L" | "GF"; round: number; slot: number } | null;
  label: string | null;
  homeEntryId: string | null;
  awayEntryId: string | null;
  homePlayers: string[];
  awayPlayers: string[];
  /** Bracket slots that will never be filled (byes). */
  homeDead: boolean;
  awayDead: boolean;
  winnerTo: Slot | null;
  loserTo: Slot | null;
  scheduledAt: string | null;
  /** The day it was played (YYYY-MM-DD, local to the court). Set with the score; DUPR gets this date. */
  playedOn?: string | null;
  court: string | null;
  /** Games from the home side's point of view. */
  games: GameScore[];
  /** Team formats (MLP, trips): one entry per line; the team that wins more lines wins. */
  lines: Line[] | null;
  status: MatchStatus;
  reportedBy: string | null;
  confirmedBy: string | null;
  duprMatchId: string | null;
  duprSyncedAt: string | null;
  duprError: string | null;
  /**
   * Where a confirmed result stands with DUPR. Two-team confirmation only makes it "ready":
   * nothing goes to DUPR until the organizer reviews and submits it.
   * Absent/null: no result yet, or the event doesn't send results to DUPR.
   */
  duprStatus?: DuprStatus | null;
  /** The organizer who submitted it, and when. */
  duprSubmittedBy?: string | null;
  duprSubmittedAt?: string | null;
}

/**
 * ready: confirmed, waiting in the organizer's review queue.
 * submitted: sent to DUPR. failed: the organizer submitted it but DUPR hasn't accepted it yet (retried hourly).
 * skipped: the organizer chose not to send it, or took it back. not_rated: nothing in it counts for DUPR.
 */
export type DuprStatus = "ready" | "submitted" | "failed" | "skipped" | "not_rated";

export type PaymentStatus = "pending" | "paid" | "refunded" | "failed";

export interface Payment extends Doc {
  entryId: string;
  eventId: string;
  userId: string;
  amountCents: number;
  applicationFeeCents: number;
  currency: string;
  provider: string;
  /** PickleHeat's own Stripe account (and test or live) that took the payment. */
  platform?: string;
  /** The organizer's Stripe account the payment was made to. */
  accountId?: string;
  providerRef: string;
  status: PaymentStatus;
  createdAt: string;
}

/** id = userId */
export interface PayoutAccount extends Doc {
  userId: string;
  provider: string;
  /** PickleHeat's own Stripe account (and test or live) this link belongs to. */
  platform?: string;
  /** Links made under other Stripe accounts, by platform, for switching back. */
  others?: Record<string, string>;
  providerAccountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
}

/** id = userId. How an organizer takes entry fees. */
export interface PaymentSettings extends Doc {
  card: boolean;
  direct: boolean;
  /** Shown to players who owe a fee: "Venmo @sam-lee", "Cash at the court". */
  directNote: string;
  refundPolicy: string;
  /** Card refunds return the fee minus what Stripe kept. */
  keepCardFee: boolean;
}

export type ChatKind = "event" | "group" | "club" | "direct";

export interface Chat extends Doc {
  kind: ChatKind;
  title: string;
  eventId: string | null;
  groupId: string | null;
  clubId: string | null;
  memberIds: string[];
  lastMessageAt: string | null;
  createdAt: string;
}

export interface Message extends Doc {
  chatId: string;
  /** null = PickleHeat bot. */
  userId: string | null;
  text: string;
  createdAt: string;
  reactions: Record<string, string[]>;
}

/** id = `${chatId}:${userId}` */
export interface ChatRead extends Doc {
  chatId: string;
  userId: string;
  at: string;
}

export interface Notification extends Doc {
  userId: string;
  kind: string;
  title: string;
  body: string;
  /** In-app path, e.g. "events/<id>" or "chats/<id>". */
  link: string | null;
  read: boolean;
  createdAt: string;
}

export interface Invite extends Doc {
  eventId: string;
  name: string;
  email: string | null;
  duprId: string | null;
  status: "pending" | "joined";
  createdAt: string;
}

/** One-time tokens already redeemed (handoff links). id = token id. */
export interface UsedToken extends Doc {
  usedAt: string;
}

// ---------- Identity (who is signing in) ----------

export interface VerifiedIdentity {
  subject: string;
  email: string | null;
  /** Google only: the email is confirmed by Google, so it is safe to link to an existing account. */
  emailVerified?: boolean;
  name?: string | null;
}

export interface IdentityVerifier {
  verify(identityToken: string): Promise<VerifiedIdentity>;
}

// ---------- Email (password reset and email confirmation) ----------

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  readonly name: string;
  /** False for the stand-in that sends nothing. */
  readonly live: boolean;
  send(m: EmailMessage): Promise<void>;
}

/** id = `${kind}:${email}`. Stops the same email being sent over and over. */
export interface EmailThrottle extends Doc {
  at: string;
}

// ---------- Push notifications (iPhone lock screen) ----------

/** One iPhone that agreed to notifications. id = the APNs device token. */
export interface Device extends Doc {
  userId: string;
  platform: "ios";
  /** TestFlight and App Store builds use "production"; builds run from Xcode use "sandbox". */
  environment: "production" | "sandbox";
  createdAt: string;
}

export interface PushMessage {
  title: string;
  body: string;
  /** In-app path opened when the notification is tapped, e.g. "events/<id>". */
  link: string | null;
  /** Number for the app icon. */
  badge?: number;
}

export interface PushSender {
  readonly name: string;
  /** Sends to each device. Returns the tokens Apple says are no longer valid, so they can be forgotten. */
  send(devices: Device[], m: PushMessage): Promise<string[]>;
}

// ---------- DUPR (ratings in, matches out) ----------

export interface DuprProfile {
  duprId: string;
  duprUserId: string;
  name: string;
  doublesRating: number | null;
  singlesRating: number | null;
  doublesReliability: number | null;
  singlesReliability: number | null;
}

export interface DuprTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
}

export interface DuprMatchUpload {
  /** Our id; DUPR echoes it back so retries are safe. */
  externalId: string;
  eventName: string;
  /** YYYY-MM-DD, the day it was played. */
  playedOn: string;
  /** Send as this DUPR club's match. The caller has checked the submitter's role. */
  clubId?: string | null;
  location: string;
  format: "singles" | "doubles";
  teamA: { duprIds: string[]; games: number[] };
  teamB: { duprIds: string[]; games: number[] };
}

export interface RatingUpdate {
  duprId: string;
  doublesRating: number | null;
  singlesRating: number | null;
  doublesReliability?: number | null;
  singlesReliability?: number | null;
}

export interface RatingProvider {
  readonly name: string;
  ssoUrl(): string;
  verifyUser(accessToken: string): Promise<DuprProfile>;
  refresh(refreshToken: string): Promise<DuprTokens>;
  matchHistory(link: DuprLink): Promise<PlayedMatch[]>;
  uploadMatch(m: DuprMatchUpload): Promise<string>;
  /** Replaces the details of a match that's already on DUPR. */
  updateMatch(duprMatchId: string, m: DuprMatchUpload): Promise<void>;
  deleteMatch(duprMatchId: string): Promise<void>;
  /** One-time setup: where DUPR sends rating changes. */
  registerWebhook(webhookUrl: string): Promise<void>;
  /** Ask DUPR to send this connected player's rating changes to the webhook. */
  subscribePlayer(duprId: string): Promise<void>;
  unsubscribePlayer(duprId: string): Promise<void>;
  /** What the player may do in rated play, e.g. BASIC_L1, PREMIUM_L1. */
  entitlements(accessToken: string): Promise<string[]>;
  clubs(accessToken: string): Promise<DuprClub[]>;
  /** Anyone can call a public webhook, so check with DUPR and return what it says now. */
  confirmRating(update: RatingUpdate): Promise<RatingUpdate>;
  parseWebhook(body: unknown): RatingUpdate[] | null;
}

// ---------- Payments (web only; money goes to the organizer's linked account) ----------

export interface CheckoutRequest {
  amountCents: number;
  applicationFeeCents: number;
  currency: string;
  destinationAccountId: string;
  description: string;
  successUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
  customerEmail: string | null;
}

export type PaymentEvent =
  | { type: "checkout_paid"; providerRef: string }
  | { type: "checkout_failed"; providerRef: string }
  | { type: "refunded"; providerRef: string }
  | { type: "account_updated"; providerAccountId: string; chargesEnabled: boolean; payoutsEnabled: boolean; detailsSubmitted: boolean };

export interface PaymentProvider {
  readonly name: string;
  /** Identifies PickleHeat's own payment account, for example "acct_123:test". */
  readonly account: string;
  /** False while payments are switched off: free events work, paid ones can't open. */
  readonly enabled: boolean;
  createAccount(user: User): Promise<string>;
  onboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<string>;
  accountStatus(accountId: string): Promise<Pick<PayoutAccount, "chargesEnabled" | "payoutsEnabled" | "detailsSubmitted">>;
  dashboardLink(accountId: string): Promise<string>;
  createCheckout(req: CheckoutRequest): Promise<{ id: string; url: string }>;
  refund(providerRef: string, accountId?: string, amountCents?: number): Promise<void>;
  /** Asks whether a checkout was paid, in case its webhook is late or lost. */
  checkoutPaid(providerRef: string, accountId?: string): Promise<boolean>;
  parseWebhook(rawBody: string, signatureHeader: string | null): Promise<PaymentEvent | null>;
}

// ---------- Tournament feeds ----------

export interface TournamentSearch {
  lat: number;
  lng: number;
  radiusMiles: number;
  today: string;
}

export interface TournamentSource {
  readonly name: string;
  readonly enabled: boolean;
  search(q: TournamentSearch): Promise<TournamentListing[]>;
}

// ---------- Everything a request handler can reach ----------

export interface Deps {
  store: Store;
  identity: IdentityVerifier;
  /** Sign in with Google. null until GOOGLE_CLIENT_IDS is set. */
  google: IdentityVerifier | null;
  email: EmailSender;
  push: PushSender;
  dupr: RatingProvider;
  payments: PaymentProvider;
  tournamentSources: TournamentSource[];
  config: AppConfig;
  now: () => Date;
  newId: () => string;
}

export interface AppConfig {
  publicBaseUrl: string;
  jwtSecret: string;
  appScheme: string;
  webAppUrl: string;
    /** Where reported messages go. */
    supportEmail: string;
  platformFeeBps: number;
  /** Added to the percentage on each paid entry, in cents. */
  platformFeeFixedCents: number;
  allowDevAuth: boolean;
}
