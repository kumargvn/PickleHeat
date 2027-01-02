// DUPR adapters.
//
// DuprHttpProvider talks to two DUPR APIs:
//  - the Partner API (mydupr.com/api): partner token, players, matches, webhooks
//  - the user API (api.dupr.gg): who logged in, and refreshing that player's token
// Paths and fields follow DUPR's OpenAPI specs (https://uat.mydupr.com/api/v3/api-docs and
// https://api.uat.dupr.gg/v3/api-docs/public). They are isolated here so nothing else changes
// when DUPR's do. `bun run dupr:check` tests the keys.
//
// MockDuprProvider behaves the same way with fake data. It is used until partner keys exist.

import { platformFetch } from "./fetch";
import type { PlayedMatch } from "../domain/types";
import type { DuprLink, DuprMatchUpload, DuprProfile, DuprTokens, RatingProvider, RatingUpdate, DuprClub } from "../ports";
import { sampleMatches, samplePlayer } from "./sample";

export type DuprEnv = "uat" | "production";

const HOSTS = {
  uat: { partner: "https://uat.mydupr.com/api", user: "https://api.uat.dupr.gg", sso: "https://uat.dupr.gg/login-external-app/" },
  production: { partner: "https://prod.mydupr.com/api", user: "https://api.dupr.gg", sso: "https://dashboard.dupr.com/login-external-app/" },
} as const;

/** Partner API paths, except those marked "user API". */
export const DUPR_PATHS = {
  partnerToken: "/auth/v1.0/token",
  refreshUserToken: "/auth/v2.0/refresh", // user API
  basicInfo: "/public/user/info", // user API
  subscriptions: "/subscription/active", // user API
  clubMembership: "/user/club/membership", // user API
  player: (duprId: string) => `/user/v1.0/${encodeURIComponent(duprId)}`,
  matchSearch: "/match/history/search",
  match: (matchId: string) => `/match/v1.0/${encodeURIComponent(matchId)}`,
  createMatch: "/match/v1.0/create",
  updateMatch: "/match/v1.0/update",
  deleteMatch: "/match/v1.0/delete",
  registerWebhook: "/v1.0/webhook",
  subscribePlayers: "/user/v1.0/subscribe/webhook-event",
};

const HISTORY_DAYS = 180;
const HISTORY_LIMIT = 25;

export interface DuprConfig {
  env: DuprEnv;
  clientKey: string;
  clientSecret: string;
  /** Club ID when matches are submitted on behalf of a club (optional). */
}

const num = (x: unknown): number | null => (typeof x === "number" && isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && isFinite(Number(x)) ? Number(x) : null);

/** One DUPR match as the player saw it, or null when it can't be used for form (no score or no rating). */
function playedMatch(h: any, duprId: string): PlayedMatch | null {
  const teams: any[] = h.teams ?? [];
  const mine = teams.findIndex((t) => [t.player1?.duprId, t.player2?.duprId].includes(duprId));
  if (mine < 0 || teams.length !== 2) return null;
  const us = teams[mine];
  const them = teams[1 - mine];
  const rating = (t: any): number | null => {
    const pre = t.preMatchRatingAndImpact ?? {};
    const kind = h.eventFormat === "SINGLES" ? "Single" : "Double";
    const rs = [1, 2].filter((n) => t[`player${n}`]).map((n) => num(pre[`preMatch${kind}RatingPlayer${n}`])).filter((x): x is number => x != null && x > 0);
    return rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : num(t.teamRating);
  };
  const teamRating = rating(us);
  const opponentRating = rating(them);
  if (teamRating == null || opponentRating == null) return null;
  const games: { us: number; them: number }[] = [];
  for (let g = 1; g <= 5; g++) {
    const a = num(us[`game${g}`]);
    const b = num(them[`game${g}`]);
    // Unplayed games come back as -1.
    if (a != null && b != null && a >= 0 && b >= 0 && a + b > 0) games.push({ us: a, them: b });
  }
  if (!games.length) return null;
  return {
    id: String(h.matchId ?? h.id),
    playedAt: new Date(h.eventDate).toISOString(),
    teamRating,
    opponentRating,
    games,
    partnerName: [us.player1, us.player2].find((p: any) => p && p.duprId !== duprId)?.fullName,
    opponentNames: [them.player1, them.player2].filter(Boolean).map((p: any) => String(p.fullName ?? "")),
    eventName: h.eventName ?? h.league ?? undefined,
  };
}

/** Field names and types only, never values: safe to log. */
export function shapeOf(v: unknown, depth = 0): string {
  if (Array.isArray(v)) return `[${v.length ? shapeOf(v[0], depth + 1) : ""}]`;
  if (v && typeof v === "object") return depth > 4 ? "{…}" : `{${Object.entries(v).map(([k, x]) => `${k}:${shapeOf(x, depth + 1)}`).join(",")}}`;
  return v === null ? "null" : typeof v;
}

export class DuprHttpProvider implements RatingProvider {
  readonly name = "dupr";
  private partner: { token: string; until: number } | null = null;

  constructor(private cfg: DuprConfig, private fetchFn: typeof fetch = platformFetch) {}

  ssoUrl(): string {
    return HOSTS[this.cfg.env].sso + btoa(this.cfg.clientKey);
  }

  private async partnerToken(): Promise<string> {
    if (this.partner && this.partner.until > Date.now() + 60_000) return this.partner.token;
    const res = await this.fetchFn(HOSTS[this.cfg.env].partner + DUPR_PATHS.partnerToken, {
      method: "POST",
      headers: { "x-authorization": btoa(`${this.cfg.clientKey}:${this.cfg.clientSecret}`) },
    });
    if (!res.ok) throw new Error(`DUPR partner token: HTTP ${res.status}`);
    const body = (await res.json()) as { result?: { token?: string; expiry?: string } };
    const token = body.result?.token;
    if (!token) throw new Error("DUPR partner token missing in response");
    const expiry = Date.parse(body.result?.expiry ?? "");
    this.partner = { token, until: isFinite(expiry) ? expiry : Date.now() + 50 * 60_000 };
    return token;
  }

  private async send(url: string, path: string, method: string, headers: Record<string, string>, body?: unknown): Promise<any> {
    const res = await this.fetchFn(url + path, {
      method,
      headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`DUPR ${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
    const out = text ? JSON.parse(text) : {};
    // DUPR can answer 200 with status FAILURE.
    if (out?.status === "FAILURE") throw new Error(`DUPR ${path}: ${String(out.message ?? JSON.stringify(out.errors ?? "failed")).slice(0, 200)}`);
    return out;
  }

  private async partnerCall(path: string, method: string, body?: unknown): Promise<any> {
    return this.send(HOSTS[this.cfg.env].partner, path, method, { authorization: `Bearer ${await this.partnerToken()}` }, body);
  }

  /** Proves the client key and secret work, without touching any player or match. */
  async checkKeys(): Promise<void> {
    await this.partnerToken();
  }

  async verifyUser(accessToken: string): Promise<DuprProfile> {
    const info = await this.send(HOSTS[this.cfg.env].user, DUPR_PATHS.basicInfo, "GET", { authorization: `Bearer ${accessToken}` });
    const who = info.results?.[0];
    if (!who?.duprId) throw new Error("DUPR did not say who logged in");
    const duprId = String(who.duprId);
    const r = (await this.partnerCall(DUPR_PATHS.player(duprId), "GET")).result ?? {};
    const ratings = r.ratings ?? {};
    return {
      duprId,
      duprUserId: duprId,
      name: String(r.fullName ?? who.fullName ?? ""),
      doublesRating: num(ratings.doubles),
      singlesRating: num(ratings.singles),
      doublesReliability: num(ratings.doublesReliabilityScore),
      singlesReliability: num(ratings.singlesReliabilityScore),
    };
  }

  async refresh(refreshToken: string): Promise<DuprTokens> {
    const body = await this.send(HOSTS[this.cfg.env].user, DUPR_PATHS.refreshUserToken, "GET", { "x-refresh-token": refreshToken });
    const r = body.result ?? {};
    if (!r.accessToken || !r.refreshToken) throw new Error("DUPR refresh returned no tokens");
    return {
      accessToken: String(r.accessToken),
      refreshToken: String(r.refreshToken),
      accessExpiresAt: new Date(Date.now() + (this.cfg.env === "uat" ? 7 : 30) * 86_400_000).toISOString(),
    };
  }

  /** The search gives match ids only; scores and opponents come from each match. */
  async matchHistory(link: DuprLink): Promise<PlayedMatch[]> {
    const now = Math.floor(Date.now() / 1000);
    const found = await this.partnerCall(DUPR_PATHS.matchSearch, "POST", {
      duprId: link.duprId,
      eventFormat: ["SINGLES", "DOUBLES"],
      startDate: now - HISTORY_DAYS * 86_400,
      endDate: now,
      limit: HISTORY_LIMIT,
      offset: 0,
    });
    const entries: any[] = found.results ?? found.result?.results ?? [];
    const out: PlayedMatch[] = [];
    for (const e of entries.slice(0, HISTORY_LIMIT)) {
      const body = await this.partnerCall(DUPR_PATHS.match(String(e.matchId)), "GET");
      const played = playedMatch(body.result ?? body, link.duprId);
      if (played) out.push(played);
    }
    return out;
  }

  private matchBody(m: DuprMatchUpload): Record<string, unknown> {
    const team = (t: DuprMatchUpload["teamA"]) => {
      const o: Record<string, unknown> = { player1: t.duprIds[0] };
      if (t.duprIds[1]) o.player2 = t.duprIds[1];
      t.games.forEach((g, i) => (o[`game${i + 1}`] = g));
      return o;
    };
    return {
      identifier: m.externalId,
      event: m.eventName,
      location: m.location,
      matchDate: m.playedOn,
      format: m.format === "singles" ? "SINGLES" : "DOUBLES",
      // DUPR: CLUB needs a clubId, PARTNER must not have one.
      ...(m.clubId ? { matchSource: "CLUB", clubId: Number(m.clubId) } : { matchSource: "PARTNER" }),
      teamA: team(m.teamA),
      teamB: team(m.teamB),
    };
  }

  async uploadMatch(m: DuprMatchUpload): Promise<string> {
    const body = await this.partnerCall(DUPR_PATHS.createMatch, "POST", this.matchBody(m));
    const code = body.result?.matchCode;
    if (!code) throw new Error("DUPR did not return a match code");
    // Updating and deleting need our identifier too, so keep them together.
    return `${code}|${m.externalId}`;
  }

  /** Corrects a match in place. It keeps the identifier it was created with. */
  async updateMatch(duprMatchId: string, m: DuprMatchUpload): Promise<void> {
    const [matchCode, identifier] = duprMatchId.split("|") as [string, string];
    const body = this.matchBody({ ...m, externalId: identifier });
    // An update clears nothing by itself, so games that no longer exist are sent as 0-0.
    for (const t of [body.teamA, body.teamB] as Record<string, unknown>[]) for (let g = 2; g <= 5; g++) t[`game${g}`] ??= 0;
    await this.partnerCall(DUPR_PATHS.updateMatch, "POST", { ...body, matchId: await this.numericId(matchCode, identifier, m) });
  }

  /** Updates want DUPR's numeric match ID; creating a match returns only its code. */
  private async numericId(matchCode: string, identifier: string, m: DuprMatchUpload): Promise<number> {
    if (/^\d+$/.test(matchCode)) return Number(matchCode);
    const day = Math.floor(Date.parse(m.playedOn) / 1000);
    const found = await this.partnerCall(DUPR_PATHS.matchSearch, "POST", {
      duprId: m.teamA.duprIds[0], eventFormat: ["SINGLES", "DOUBLES"], startDate: day - 7 * 86_400, endDate: Math.floor(Date.now() / 1000) + 86_400, limit: HISTORY_LIMIT, offset: 0,
    });
    const hit = (found.results ?? found.result?.results ?? []).find((e: any) => e.matchCode === matchCode || e.externalId === identifier || e.identifier === identifier);
    if (!hit) throw new Error("DUPR couldn't find the match to correct");
    return Number(hit.matchId);
  }

  async deleteMatch(duprMatchId: string): Promise<void> {
    const [matchCode, identifier] = duprMatchId.split("|");
    await this.partnerCall(DUPR_PATHS.deleteMatch, "DELETE", { matchCode, identifier });
  }

  async registerWebhook(webhookUrl: string): Promise<void> {
    await this.partnerCall(DUPR_PATHS.registerWebhook, "POST", { webhookUrl, topics: ["RATING"] });
  }

  async subscribePlayer(duprId: string): Promise<void> {
    await this.partnerCall(DUPR_PATHS.subscribePlayers, "POST", { duprIds: [duprId], topic: "RATING" });
  }

  async unsubscribePlayer(duprId: string): Promise<void> {
    await this.partnerCall(DUPR_PATHS.subscribePlayers, "DELETE", { duprIds: [duprId], topic: "RATING" });
  }

  async entitlements(accessToken: string): Promise<string[]> {
    const body = await this.send(HOSTS[this.cfg.env].user, DUPR_PATHS.subscriptions, "POST", { authorization: `Bearer ${accessToken}` });
    // The spec has a list of subscriptions; the guide shows a single one.
    const subs: any[] = body.subscriptions ?? body.result?.subscriptions ?? (body.entitlements ? [body] : body.result?.entitlements ? [body.result] : null);
    if (!Array.isArray(subs)) throw new Error(`DUPR returned no entitlements (fields: ${Object.keys(body).join(", ")})`);
    return [...new Set(subs.flatMap((s) => (Array.isArray(s?.entitlements?.tournaments) ? s.entitlements.tournaments.map(String) : [])))];
  }

  async clubs(accessToken: string): Promise<DuprClub[]> {
    const body = await this.send(HOSTS[this.cfg.env].user, DUPR_PATHS.clubMembership, "GET", { authorization: `Bearer ${accessToken}` });
    // DUPR's spec doesn't say how the list is wrapped, so take every object with a club ID and a role, wherever it sits.
    const found = new Map<string, DuprClub>();
    const visit = (v: any, depth: number): void => {
      if (!v || typeof v !== "object" || depth > 6) return;
      if (!Array.isArray(v)) {
        const id = v.clubId ?? v.club?.clubId ?? v.club?.id;
        const role = [v.role, v.clubRole, v.userRole, ...(Array.isArray(v.roles) ? v.roles : [])].map((r) => String(r?.role ?? r?.name ?? r ?? "").toUpperCase());
        if (id != null && role.some(Boolean)) {
          const best = ["DIRECTOR", "ORGANIZER"].find((r) => role.includes(r)) ?? role.find(Boolean)!;
          found.set(String(id), { clubId: String(id), name: String(v.clubName ?? v.club?.clubName ?? v.club?.name ?? v.name ?? "DUPR club"), role: best });
          return;
        }
      }
      for (const x of Object.values(v)) visit(x, depth + 1);
    };
    visit(body, 0);
    if (!found.size) console.warn("DUPR listed no clubs; reply shape:", shapeOf(body));
    return [...found.values()];
  }

  async confirmRating(update: RatingUpdate): Promise<RatingUpdate> {
    const r = (await this.partnerCall(DUPR_PATHS.player(update.duprId), "GET")).result?.ratings;
    // No ratings at all is a bad reply, not an unrated player (DUPR says "NR" for that).
    if (!r) throw new Error("DUPR's reply had no ratings");
    return {
      duprId: update.duprId,
      doublesRating: num(r.doubles),
      singlesRating: num(r.singles),
      doublesReliability: num(r.doublesReliabilityScore),
      singlesReliability: num(r.singlesReliabilityScore),
    };
  }

  parseWebhook(body: unknown): RatingUpdate[] | null {
    const b = body as any;
    const topic = String(b?.topic ?? b?.event ?? "");
    if (!["RATING", "RATING_SEED"].includes(topic)) return null;
    const items: any[] = Array.isArray(b.message) ? b.message : Array.isArray(b.data) ? b.data : [b.message ?? b.data ?? b];
    return items
      .filter((x) => x && (x.duprId || x.dupr_id))
      .map((x) => ({
        duprId: String(x.duprId ?? x.dupr_id),
        doublesRating: num(x.rating?.doubles ?? x.doubles ?? x.doublesRating),
        singlesRating: num(x.rating?.singles ?? x.singles ?? x.singlesRating),
        doublesReliability: num(x.rating?.doublesReliability ?? x.doublesReliability),
        singlesReliability: num(x.rating?.singlesReliability ?? x.singlesReliability),
      }));
  }
}

/** Stand-in for DUPR until partner keys arrive. Every user who connects becomes a copy of the sample player. */
export class MockDuprProvider implements RatingProvider {
  readonly name = "dupr-mock";
  uploads: DuprMatchUpload[] = [];

  /** Clock for the sample match dates; tests and vectors pin it. */
  today: () => Date = () => new Date();

  constructor(private publicBaseUrl: string) {}

  ssoUrl(): string {
    return `${this.publicBaseUrl}/v1/dupr/mock-login`;
  }

  async verifyUser(accessToken: string): Promise<DuprProfile> {
    if (!accessToken.startsWith("mock-")) throw new Error("Not a mock DUPR token");
    const who = accessToken.slice(5) || "player";
    return {
      duprId: `MOCK-${who.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "PLAYER"}`,
      duprUserId: `mock-${who}`,
      name: samplePlayer.name,
      doublesRating: samplePlayer.doublesRating,
      singlesRating: samplePlayer.singlesRating,
      doublesReliability: 100,
      singlesReliability: 80,
    };
  }

  async refresh(refreshToken: string): Promise<DuprTokens> {
    return { accessToken: refreshToken.replace("refresh-", "mock-"), refreshToken, accessExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString() };
  }

  async matchHistory(): Promise<PlayedMatch[]> {
    return sampleMatches(this.today().toISOString().slice(0, 10));
  }

  async uploadMatch(m: DuprMatchUpload): Promise<string> {
    this.uploads.push(m);
    return `mock-match-${m.externalId}`;
  }

  updates: { id: string; match: DuprMatchUpload }[] = [];
  async updateMatch(id: string, match: DuprMatchUpload): Promise<void> {
    this.updates.push({ id, match });
  }

  async deleteMatch(): Promise<void> {}
  async registerWebhook(): Promise<void> {}
  async subscribePlayer(): Promise<void> {}
  async unsubscribePlayer(): Promise<void> {}

  /** Stand-in accounts: "mock-banned…" is restricted, "mock-plus…" has DUPR+. */
  async entitlements(accessToken: string): Promise<string[]> {
    if (accessToken.startsWith("mock-banned")) return [];
    return accessToken.startsWith("mock-plus") ? ["BASIC_L1", "PREMIUM_L1"] : ["BASIC_L1"];
  }

  /** "mock-director…" runs a stand-in club; everyone else only plays there. */
  async clubs(accessToken: string): Promise<DuprClub[]> {
    return [{ clubId: "1234567890", name: "Sample DUPR Club", role: accessToken.startsWith("mock-director") ? "DIRECTOR" : "PLAYER" }];
  }

  async confirmRating(update: RatingUpdate): Promise<RatingUpdate> {
    return update;
  }

  parseWebhook(body: unknown): RatingUpdate[] | null {
    const b = body as any;
    if (b?.topic !== "RATING") return null;
    return [{ duprId: String(b.duprId), doublesRating: num(b.doubles), singlesRating: num(b.singles) }];
  }
}
