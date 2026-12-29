// The real DUPR adapter against canned responses shaped like DUPR's OpenAPI specs.
import { expect, test } from "bun:test";
import { DuprHttpProvider } from "../src/adapters/dupr";
import type { DuprLink } from "../src/ports";

function setup(routes: Record<string, unknown>, clubId?: string) {
  const calls: { key: string; headers: Record<string, string>; body: any }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url}`;
    calls.push({ key, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (key.endsWith("/auth/v1.0/token")) return Response.json({ status: "SUCCESS", result: { token: "partner", expiry: new Date(Date.now() + 3_600_000).toISOString() } });
    return key in routes ? Response.json(routes[key]) : new Response("no route", { status: 404 });
  }) as unknown as typeof fetch;
  return { calls, dupr: new DuprHttpProvider({ env: "uat", clientKey: "k", clientSecret: "s", clubId }, fake) };
}
const P = "https://uat.mydupr.com/api";
const U = "https://api.uat.dupr.gg";
const upload = { externalId: "m1@1", eventName: "Heat", playedAt: "2026-12-27T10:00:00Z", location: "Austin, TX", format: "doubles" as const, teamA: { duprIds: ["AAAAAA", "BBBBBB"], games: [11] }, teamB: { duprIds: ["CCCCCC", "DDDDDD"], games: [7] } };

test("login: user token names the player, partner token reads the ratings", async () => {
  const { dupr, calls } = setup({
    [`GET ${U}/public/user/info`]: { status: "SUCCESS", results: [{ duprId: "AAAAAA" }] },
    [`GET ${P}/user/v1.0/AAAAAA`]: { status: "SUCCESS", result: { id: "AAAAAA", fullName: "Ann", ratings: { doubles: "4.125", singles: "NR", doublesReliabilityScore: 90 } } },
  });
  expect(await dupr.verifyUser("user")).toMatchObject({ duprId: "AAAAAA", name: "Ann", doublesRating: 4.125, singlesRating: null, doublesReliability: 90 });
  expect(calls.map((c) => c.headers.authorization ?? c.headers["x-authorization"])).toEqual(["Bearer user", btoa("k:s"), "Bearer partner"]);
});

test("a 200 with status FAILURE is an error", async () => {
  const { dupr } = setup({ [`GET ${U}/public/user/info`]: { status: "FAILURE", errors: ["bad token"] } });
  await expect(dupr.verifyUser("user")).rejects.toThrow("bad token");
});

test("refresh sends the refresh token in its own header", async () => {
  const { dupr, calls } = setup({ [`GET ${U}/auth/v2.0/refresh`]: { result: { accessToken: "a2", refreshToken: "r2" } } });
  expect(await dupr.refresh("r1")).toMatchObject({ accessToken: "a2", refreshToken: "r2" });
  expect(calls[0]!.headers).toEqual({ "x-refresh-token": "r1" });
});

test("create then delete uses the match code and identifier", async () => {
  const { dupr, calls } = setup({ [`POST ${P}/match/v1.0/create`]: { status: "SUCCESS", result: { identifier: "m1@1", matchCode: "0123" } }, [`DELETE ${P}/match/v1.0/delete`]: { status: "SUCCESS" } });
  const id = await dupr.uploadMatch(upload);
  await dupr.deleteMatch(id);
  expect(calls[1]!.body).toMatchObject({ matchSource: "PARTNER", matchDate: "2026-12-27", format: "DOUBLES", teamA: { player1: "AAAAAA", player2: "BBBBBB", game1: 11 } });
  expect(calls[1]!.body.clubId).toBeUndefined();
  expect(calls[2]!.body).toEqual({ matchCode: "0123", identifier: "m1@1" });
});

test("with a club id, matches are club matches", async () => {
  const { dupr, calls } = setup({ [`POST ${P}/match/v1.0/create`]: { result: { matchCode: "1" } } }, "42");
  await dupr.uploadMatch(upload);
  expect(calls[1]!.body).toMatchObject({ matchSource: "CLUB", clubId: 42 });
});

test("history reads each match and ignores unplayed games", async () => {
  const team = (a: string, g: number, r: number) => ({ player1: { duprId: a, fullName: a }, game1: g, game2: -1, teamRating: "0", preMatchRatingAndImpact: { preMatchSingleRatingPlayer1: r } });
  const { dupr } = setup({
    [`POST ${P}/match/history/search`]: { results: [{ matchId: 9 }] },
    [`GET ${P}/match/v1.0/9`]: { result: { matchId: 9, eventDate: "2026-12-01", eventFormat: "SINGLES", teams: [team("ZZZZZZ", 5, 4), team("AAAAAA", 11, 3.5)] } },
  });
  expect(await dupr.matchHistory({ duprId: "AAAAAA" } as DuprLink)).toMatchObject([{ id: "9", teamRating: 3.5, opponentRating: 4, games: [{ us: 11, them: 5 }] }]);
});

test("rating webhook in DUPR's envelope", () => {
  const { dupr } = setup({});
  expect(dupr.parseWebhook({ clientId: "x", event: "RATING", message: { duprId: "AAAAAA", rating: { doubles: "4.2", singles: "3.9", doublesReliability: 88 } } })).toEqual([{ duprId: "AAAAAA", doublesRating: 4.2, singlesRating: 3.9, doublesReliability: 88, singlesReliability: null }]);
});
