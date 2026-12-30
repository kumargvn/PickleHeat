// What DUPR says a connected player may do.
//  - BASIC_L1: required for everyone. Without it DUPR has restricted the account from rated play.
//  - PREMIUM_L1: DUPR+ members; needed to enter "DUPR+ members only" events.
//  - Club roles: only a DUPR club's directors and organizers can link it or send matches for it.
// Entitlements may be cached for 24 hours at most (DUPR's rule). Club roles are always asked fresh.

import { db } from "../db";
import { HttpError } from "../http";
import type { Deps, DuprClub, DuprLink } from "../ports";
import { ensureFreshToken } from "./duprSync";

export type Entitlement = "BASIC_L1" | "PREMIUM_L1";
const MAX_AGE = 24 * 3_600_000;

function duprError(e: unknown, who: string): HttpError {
  console.warn("DUPR access check failed", (e as Error).message);
  // 401/403: the login ended or the player withdrew consent in DUPR's settings.
  if (/HTTP 40[13]\b|no tokens/.test((e as Error).message)) return new HttpError(409, `${who} to reconnect DUPR: disconnect it in Profile, then connect again`, "dupr_reconnect");
  return new HttpError(503, "DUPR isn't answering right now. Try again in a moment.", "dupr_unavailable");
}

async function entitlements(deps: Deps, link: DuprLink, need: Entitlement, who: string): Promise<string[]> {
  const age = deps.now().getTime() - Date.parse(link.entitlementsAt ?? "");
  // Someone who was refused is asked about again right away, so an upgrade or a lifted restriction counts at once.
  if (link.entitlements?.includes(need) && age >= 0 && age < MAX_AGE) return link.entitlements;
  try {
    const fresh = await ensureFreshToken(deps, link);
    const got = await deps.dupr.entitlements(fresh.accessToken);
    await db(deps).dupr.put({ ...fresh, entitlements: got, entitlementsAt: deps.now().toISOString() });
    return got;
  } catch (e) {
    throw duprError(e, who);
  }
}

/** Throws unless every one of these players has it. Players without DUPR are left to the event's own "connect DUPR" rule, except for DUPR+. */
export async function requireEntitlement(deps: Deps, userIds: string[], need: Entitlement, actingUserId: string | null): Promise<void> {
  for (const id of userIds) {
    const me = id === actingUserId;
    const name = me ? "You" : ((await db(deps).users.get(id))?.name ?? "A player");
    const link = await db(deps).dupr.get(id);
    if (!link) {
      if (need === "BASIC_L1") continue;
      throw new HttpError(409, `${name} need${me ? "" : "s"} to connect DUPR first`, "dupr_required");
    }
    if ((await entitlements(deps, link, need, `${name} need${me ? "" : "s"}`)).includes(need)) continue;
    if (need === "PREMIUM_L1") throw new HttpError(403, `This event is for DUPR+ members. ${name} do${me ? "" : "es"}n't have DUPR+ yet.`, "dupr_plus_required");
    throw new HttpError(403, `DUPR has restricted ${me ? "your" : `${name}'s`} account from rated play. Contact DUPR support to fix this.`, "dupr_restricted");
  }
}

/** The DUPR clubs this player may send matches for. */
export async function manageableClubs(deps: Deps, userId: string): Promise<DuprClub[]> {
  return (await memberships(deps, userId)).filter((c) => c.role === "DIRECTOR" || c.role === "ORGANIZER");
}

async function memberships(deps: Deps, userId: string): Promise<DuprClub[]> {
  const link = await db(deps).dupr.get(userId);
  if (!link) return [];
  try {
    const fresh = await ensureFreshToken(deps, link);
    return await deps.dupr.clubs(fresh.accessToken);
  } catch (e) {
    throw duprError(e, "You need");
  }
}

/** For the create form: the clubs they can choose, and why there are none. */
export async function clubChoices(deps: Deps, userId: string): Promise<{ clubs: DuprClub[]; note: string | null }> {
  const all = await memberships(deps, userId);
  const clubs = all.filter((c) => c.role === "DIRECTOR" || c.role === "ORGANIZER");
  const note = clubs.length ? null
    : all.length ? `DUPR lists you as ${all.map((c) => `${c.role.toLowerCase()} of ${c.name}`).slice(0, 3).join(", ")}. Only directors and organizers can send results for a club.`
      : "DUPR doesn't list you in any club.";
  return { clubs, note };
}

export async function requireClubRole(deps: Deps, userId: string, clubId: string): Promise<DuprClub> {
  const club = (await manageableClubs(deps, userId)).find((c) => c.clubId === clubId);
  if (!club) throw new HttpError(403, "Only a director or organizer of that DUPR club can do this", "dupr_club_role");
  return club;
}

/** Stops rating updates for a player who disconnects or leaves. */
export async function forgetDupr(deps: Deps, userId: string): Promise<void> {
  const link = await db(deps).dupr.get(userId);
  if (link) await deps.dupr.unsubscribePlayer(link.duprId).catch((e) => console.warn("DUPR unsubscribe failed", (e as Error).message));
  await db(deps).dupr.delete(userId);
  await db(deps).history.delete(userId);
}
