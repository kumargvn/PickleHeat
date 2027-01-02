// DUPR's access rules: restricted players, DUPR+ events, club roles, leaving.
import { beforeAll, expect, test } from "bun:test";
import { handle } from "../src/app";
import { buildDeps } from "../src/deps";
import { MemoryStore } from "../src/adapters/memoryStore";
import { MockDuprProvider } from "../src/adapters/dupr";
import { db } from "../src/db";
import type { Deps } from "../src/ports";

let deps: Deps, mock: MockDuprProvider, clock: number;
const token: Record<string, string> = {};
async function call(method: string, path: string, who?: string, body?: unknown) {
  const res = await handle(new Request("http://api.test" + path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${token[who] ?? who}` } : {}) }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), deps);
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const uid = async (who: string) => (await call("GET", "/v1/me", who)).body.user.id as string;
const newEvent = (over: object = {}) => ({ kind: "league", style: "flex_ladder", format: "doubles", name: "Test Climb", startDate: new Date(clock + 86_400_000).toISOString().slice(0, 10), weeks: 2, capacity: 8, state: "TX", ...over });

beforeAll(async () => {
  deps = buildDeps({ PUBLIC_BASE_URL: "http://api.test", JWT_SECRET: "x".repeat(40), ALLOW_DEV_AUTH: "true" }, new MemoryStore());
  mock = deps.dupr as MockDuprProvider;
  clock = Date.now();
  deps.now = () => new Date(clock);
  for (const who of ["director", "ann", "plus", "banned"]) {
    token[who] = (await call("POST", "/v1/auth/apple", undefined, { identityToken: `dev:${who}`, name: who })).body.token;
    const t = new URL((await call("POST", "/v1/dupr/connect-session", who, { client: "app" })).body.url).searchParams.get("t")!;
    expect((await call("POST", "/v1/dupr/link", t, { userToken: `mock-${who}`, refreshToken: `refresh-${who}` })).status).toBe(200);
  }
});

async function openEvent(who: string, over: object = {}) {
  const r = await call("POST", "/v1/events", who, newEvent(over));
  expect(r.status).toBeLessThan(300);
  await call("POST", `/v1/events/${r.body.event.id}/publish`, who);
  return r.body.event.id as string;
}

test("a restricted player can't create, enter, or be added", async () => {
  expect((await call("POST", "/v1/events", "banned", newEvent())).body.code).toBe("dupr_restricted");
  const id = await openEvent("director");
  const r = await call("POST", `/v1/events/${id}/register`, "banned", {});
  expect(r.status).toBe(403);
  expect(r.body.code).toBe("dupr_restricted");
  expect((await call("POST", `/v1/events/${id}/register`, "ann", {})).status).toBeLessThan(300);
});

test("DUPR+ events only take DUPR+ members", async () => {
  const id = await openEvent("director", { duprPlusOnly: true });
  expect((await call("POST", `/v1/events/${id}/register`, "ann", {})).body.code).toBe("dupr_plus_required");
  expect((await call("POST", `/v1/events/${id}/register`, "plus", {})).status).toBeLessThan(300);
});

test("entitlements are cached for a day, never longer; a refusal is never cached", async () => {
  const real = mock.entitlements.bind(mock);
  let asked = 0;
  mock.entitlements = async (t) => (asked++, real(t));
  await call("POST", "/v1/events", "ann", newEvent());
  const first = asked;
  await call("POST", "/v1/events", "ann", newEvent());
  expect(asked).toBe(first);
  clock += 24 * 3_600_000 + 1;
  await call("POST", "/v1/events", "ann", newEvent());
  expect(asked).toBe(first + 1);
  await call("POST", "/v1/events", "banned", newEvent());
  await call("POST", "/v1/events", "banned", newEvent());
  expect(asked).toBe(first + 3);
  // DUPR down: no old answer past its day. Consent withdrawn: ask to reconnect.
  clock += 24 * 3_600_000 + 1;
  mock.entitlements = async () => { throw new Error("DUPR /subscription/active: HTTP 500"); };
  expect((await call("POST", "/v1/events", "ann", newEvent())).body.code).toBe("dupr_unavailable");
  mock.entitlements = async () => { throw new Error("DUPR /subscription/active: HTTP 401"); };
  expect((await call("POST", "/v1/events", "ann", newEvent())).body.code).toBe("dupr_reconnect");
  mock.entitlements = real;
});

test("only a club's director or organizer can link it, and the role is checked again when sending", async () => {
  expect((await call("GET", "/v1/dupr/clubs", "ann")).body).toEqual({ clubs: [], note: "DUPR lists you as player of Sample DUPR Club. Only directors and organizers can send results for a club." });
  expect((await call("GET", "/v1/dupr/clubs", "director")).body.clubs.length).toBe(1);
  expect((await call("POST", "/v1/events", "ann", newEvent({ duprClubId: "1234567890" }))).body.code).toBe("dupr_club_role");
  const made = (await call("POST", "/v1/events", "director", newEvent({ duprClubId: "1234567890" }))).body.event;
  expect(made.duprClubName).toBe("Sample DUPR Club");

  const [a, b] = [await uid("ann"), await uid("plus")];
  const m = { id: "cm", eventId: made.id, roundId: null, groupId: null, round: 1, pool: null, bracket: null, label: null, homeEntryId: null, awayEntryId: null, homePlayers: [a], awayPlayers: [b], homeDead: false, awayDead: false, winnerTo: null, loserTo: null, scheduledAt: null, court: null, games: [{ us: 11, them: 5 }], lines: null, status: "confirmed", reportedBy: a, confirmedBy: b, duprMatchId: null, duprSyncedAt: null, duprError: null, duprStatus: "ready" };
  await db(deps).matches.put(m as never);
  const clubs = mock.clubs.bind(mock);
  mock.clubs = async () => [];
  expect((await call("POST", "/v1/matches/cm/dupr/submit", "director")).body.code).toBe("dupr_club_role");
  expect(mock.uploads.length).toBe(0);
  mock.clubs = clubs;
  expect((await call("POST", "/v1/matches/cm/dupr/submit", "director")).body.match.duprStatus).toBe("submitted");
  expect(mock.uploads.at(-1)?.clubId).toBe("1234567890");

  await db(deps).matches.put({ ...m, id: "bm", homePlayers: [await uid("banned")] } as never);
  const bad = (await call("POST", "/v1/matches/bm/dupr/submit", "director")).body.match;
  expect(bad.duprStatus).toBe("failed");
  expect(bad.duprError).toContain("restricted");
});

test("the webhook answers 200 to anything, and leaving unsubscribes", async () => {
  expect((await call("GET", "/v1/webhooks/dupr")).status).toBe(200);
  for (const body of ["", "not json", "{}", '{"event":"RATING","message":null}']) expect((await call("POST", "/v1/webhooks/dupr", undefined, body)).status).toBe(200);
  const gone: string[] = [];
  mock.unsubscribePlayer = async (id?: string) => void gone.push(String(id));
  await call("DELETE", "/v1/dupr/link", "plus");
  expect((await call("DELETE", "/v1/me", "banned")).status).toBeLessThan(300);
  expect(gone).toEqual(["MOCK-PLUS", "MOCK-BANNED"]);
});

test("a rating DUPR no longer has is cleared, by webhook and by Sync now", async () => {
  const me = async () => (await call("GET", "/v1/me", "ann")).body.dupr;
  const id = (await me()).duprId;
  const real = mock.confirmRating;
  const hook = () => call("POST", "/v1/webhooks/dupr", undefined, { topic: "RATING", duprId: id, doubles: 3.6, singles: 3.6 });
  mock.confirmRating = async (u) => ({ ...u, doublesRating: 3.6, singlesRating: 3.64 });
  await hook();
  expect(await me()).toMatchObject({ doublesRating: 3.6, singlesRating: 3.64 });
  mock.confirmRating = async () => { throw new Error("DUPR is down"); };
  await hook();
  await call("POST", "/v1/dupr/sync", "ann");
  expect(await me()).toMatchObject({ doublesRating: 3.6, singlesRating: 3.64 }); // kept
  mock.confirmRating = async (u) => ({ ...u, doublesRating: 3.61, singlesRating: null });
  await hook();
  expect(await me()).toMatchObject({ doublesRating: 3.61, singlesRating: null });
  mock.confirmRating = async (u) => ({ ...u, doublesRating: null, singlesRating: null });
  expect((await call("POST", "/v1/dupr/sync", "ann")).body.dupr).toMatchObject({ doublesRating: null, singlesRating: null });
  mock.confirmRating = real;
});
