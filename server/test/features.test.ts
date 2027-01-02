// Heat times, reminders, open play, the public list, next season, and chat safety.
import { beforeAll, expect, test } from "bun:test";
import { handle } from "../src/app";
import { buildDeps } from "../src/deps";
import { MemoryStore } from "../src/adapters/memoryStore";
import type { LogEmailSender } from "../src/adapters/email";
import { db } from "../src/db";
import { nextSeasonName } from "../src/services/events";
import { sendReminders } from "../src/services/heatTimes";
import { clean } from "../src/services/safety";
import type { Deps } from "../src/ports";

const ENV = { PUBLIC_BASE_URL: "http://api.test", WEB_APP_URL: "http://web.test/app/", JWT_SECRET: "x".repeat(40), ALLOW_DEV_AUTH: "true" };
let deps: Deps, now = new Date("2027-03-01T16:00:00Z"); // Monday 10 AM in Texas
const token: Record<string, string> = {}, id: Record<string, string> = {};
const PEOPLE = ["org", "ann", "bo", "cy", "dee", "eli"];
async function call(method: string, path: string, who: string | null, body?: unknown) {
  const res = await handle(new Request("http://api.test" + path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${token[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined }), deps);
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const at = (iso: string) => { now = new Date(iso); };
const league = (extra = {}) => ({ kind: "league", style: "flex_ladder", format: "doubles", name: "Cedar Climb", startDate: "2027-03-01", weeks: 1, roundDays: 7, capacity: 8, venue: "Main Park", state: "TX", requireDuprVerified: false, ...extra });
const titles = async (who: string) => (await call("GET", "/v1/notifications", who)).body.notifications.map((n: any) => n.title);

let evId = "", roundId = "", heat: any;
beforeAll(async () => {
  deps = buildDeps(ENV, new MemoryStore());
  deps.now = () => now;
  for (const who of PEOPLE) {
    const r = (await (await handle(new Request("http://api.test/v1/auth/apple", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identityToken: `dev:${who}`, name: who }) }), deps)).json()) as any;
    token[who] = r.token;
    id[who] = (await call("GET", "/v1/me", who)).body.user.id;
    const t = new URL((await call("POST", "/v1/dupr/connect-session", who, { client: "app" })).body.url).searchParams.get("t")!;
    token.link = t;
    await call("POST", "/v1/dupr/link", "link", { userToken: `mock-${who}`, refreshToken: "r" });
  }
  evId = (await call("POST", "/v1/events", "org", league())).body.event.id;
  await call("POST", `/v1/events/${evId}/publish`, "org");
  for (const who of ["ann", "bo", "cy", "dee"]) expect((await call("POST", `/v1/events/${evId}/register`, who, {})).status).toBe(201);
  const rv = (await call("POST", `/v1/events/${evId}/rounds/start`, "org")).body;
  roundId = rv.round.id;
  heat = rv.groups[0].group;
});

test("a heat finds a time that suits everyone, then sets it", async () => {
  const times = (await call("GET", `/v1/rounds/${roundId}`, "ann")).body.times;
  expect(times.days[0]).toBe("2027-03-01");
  expect(times.days).toHaveLength(8);
  const set = (who: string, slots: unknown) => call("PUT", `/v1/groups/${heat.id}/times`, who, { slots });
  await set("ann", ["2027-03-02:evening", "2027-03-03:morning"]);
  await set("bo", ["2027-03-02:evening", "2020-01-01:evening", "2027-03-02:midnight"]);
  const three = (await set("cy", ["2027-03-02:evening", "2027-03-03:morning"])).body.times;
  expect(three.byPlayer[id.bo]).toEqual(["2027-03-02:evening"]); // days outside the round and unknown parts are dropped
  expect(three.best[0]).toMatchObject({ slot: "2027-03-02:evening" });
  await set("dee", ["2027-03-02:evening"]);
  const chat = (await call("GET", `/v1/chats/${heat.chatId}/messages`, "ann")).body.messages.map((m: any) => m.text);
  expect(chat.filter((t: string) => t.includes("Everyone can play Tuesday, Mar 2, evening"))).toHaveLength(1);
  expect((await set("eli", [])).status).toBe(403);
  expect((await set("ann", "nope")).status).toBe(422);

  expect((await call("PUT", `/v1/groups/${heat.id}/play`, "eli", { date: "2027-03-02", time: "18:30" })).status).toBe(403);
  expect((await call("PUT", `/v1/groups/${heat.id}/play`, "ann", { date: "2027-02-20", time: "18:30" })).status).toBe(422);
  const play = (await call("PUT", `/v1/groups/${heat.id}/play`, "ann", { date: "2027-03-02", time: "18:30" })).body.group.play;
  expect(play).toMatchObject({ at: "2027-03-02T18:30", place: "Main Park" });
  expect(await titles("bo")).toContain("Your heat has a time");
  const live = (await call("GET", "/v1/me/live", "bo")).body.items;
  expect(live[0].play.at).toBe("2027-03-02T18:30");
  expect(live[0].match.scheduledAt).toStartWith("2027-03-02");
});

test("when and where a heat plays stays with the heat and the organizer", async () => {
  expect((await call("GET", `/v1/rounds/${roundId}`, "eli")).body.groups[0].group.play).toBeNull();
  expect((await call("GET", `/v1/rounds/${roundId}`, "eli")).body.times).toBeNull();
  expect((await call("GET", `/v1/rounds/${roundId}`, "org")).body.groups[0].group.play.place).toBe("Main Park");
});

test("reminders go out once, in the daytime, and by email to confirmed addresses", async () => {
  const bo = (await db(deps).users.get(id.bo))!;
  await db(deps).users.put({ ...bo, email: "bo@example.com", emailVerified: true });
  const mail = deps.email as LogEmailSender; mail.sent = [];
  at("2027-03-02T09:00:00Z"); // 3 AM in Texas
  expect(await sendReminders(deps)).toBe(0);
  at("2027-03-02T15:00:00Z");
  expect(await sendReminders(deps)).toBe(1);
  expect(await sendReminders(deps)).toBe(0);
  expect(await titles("ann")).toContain("Your heat plays today");
  const toBo = () => mail.sent.filter((m) => m.to === "bo@example.com").map((m) => m.subject);
  expect(toBo()).toEqual(["Your heat plays today"]);
  await call("PATCH", "/v1/me", "bo", { emailUpdates: false });
  await call("PUT", `/v1/groups/${heat.id}/play`, "ann", { date: "2027-03-03", time: "19:00", place: "East Courts" });
  expect(toBo()).toHaveLength(1);
  at("2027-03-04T16:00:00Z"); // played last night, no scores yet
  await sendReminders(deps);
  expect(await titles("cy")).toContain("Enter your scores");
});

test("the public list shows only events their organizer listed", async () => {
  const list = async () => (await call("GET", "/v1/public/events", null)).body.events.map((e: any) => e.name);
  const a = (await call("POST", "/v1/events", "org", league({ name: "Listed", startDate: "2027-04-01", listed: true }))).body.event;
  const b = (await call("POST", "/v1/events", "org", league({ name: "Quiet", startDate: "2027-04-01" }))).body.event;
  expect(await list()).toEqual([]); // still a draft
  await call("POST", `/v1/events/${a.id}/publish`, "org");
  await call("POST", `/v1/events/${b.id}/publish`, "org");
  expect(await list()).toEqual(["Listed"]);
  expect((await call("PUT", `/v1/events/${b.id}/listing`, "ann", { listed: true })).status).toBe(403);
  await call("PUT", `/v1/events/${b.id}/listing`, "org", { listed: true });
  expect(await list()).toEqual(["Listed", "Quiet"]);
});

test("next season copies the settings and tells last season's players when it opens", async () => {
  expect([nextSeasonName("Cedar Climb"), nextSeasonName("Cedar Climb, Season 2"), nextSeasonName("Season 9 Smash")]).toEqual(["Cedar Climb, Season 2", "Cedar Climb, Season 3", "Season 10 Smash"]);
  expect((await call("POST", `/v1/events/${evId}/next-season`, "ann", { startDate: "2027-05-01" })).status).toBe(403);
  const next = (await call("POST", `/v1/events/${evId}/next-season`, "org", { startDate: "2027-05-01" })).body.event;
  expect(next).toMatchObject({ name: "Cedar Climb, Season 2", status: "draft", startDate: "2027-05-01", venue: "Main Park", ladder: [] });
  expect((await titles("ann")).some((t: string) => t.includes("Season 2"))).toBe(false);
  await call("POST", `/v1/events/${next.id}/publish`, "org");
  expect(await titles("ann")).toContain("Cedar Climb, Season 2 is open");
});

test("open play: post a game, fill it, leave it, cancel it", async () => {
  const body = { date: "2027-03-05", time: "18:00", place: "Main Park", state: "TX", spots: 2, note: "bring balls" };
  expect((await call("POST", "/v1/games", "ann", { ...body, date: "2027-03-01" })).status).toBe(422);
  const g = (await call("POST", "/v1/games", "ann", body)).body.game;
  const seen = (await call("GET", "/v1/games", "bo")).body.games;
  expect(seen).toHaveLength(1);
  expect(seen[0].chatId).toBe("");
  expect((await call("POST", `/v1/games/${g.id}/join`, "bo")).body.game.playerIds).toEqual([id.ann, id.bo]);
  expect(await titles("ann")).toContain("Your game is full");
  expect((await call("POST", `/v1/games/${g.id}/join`, "cy")).body.code).toBe("full");
  expect((await call("GET", "/v1/games", "cy")).body.games).toHaveLength(0);
  at("2027-03-05T15:00:00Z");
  await sendReminders(deps); await sendReminders(deps);
  expect((await titles("bo")).filter((t: string) => t === "Your game is today")).toHaveLength(1);
  await call("POST", `/v1/games/${g.id}/leave`, "bo");
  expect((await call("GET", "/v1/games", "cy")).body.games).toHaveLength(1);
  await call("POST", `/v1/games/${g.id}/join`, "cy");
  expect((await call("POST", `/v1/games/${g.id}/leave`, "ann")).body.game.status).toBe("cancelled");
  expect(await titles("cy")).toContain("Your game is cancelled");
  const narrow = (await call("POST", "/v1/games", "ann", { ...body, date: "2027-03-08", minRating: 7.5 })).body.game;
  expect((await call("POST", `/v1/games/${narrow.id}/join`, "bo")).body.code).toBe("rating");
});

test("report, block, remove, and the word filter", async () => {
  expect(clean("that was shitty, nice shot at Scunthorpe")).toBe("that was s•••••, nice shot at Scunthorpe");
  const chat = heat.chatId, say = async (who: string, text: string) => (await call("POST", `/v1/chats/${chat}/messages`, who, { text })).body.message;
  const texts = async (who: string) => (await call("GET", `/v1/chats/${chat}/messages`, who)).body.messages.map((m: any) => m.text);
  const bad = await say("bo", "you can't play");
  const mail = deps.email as LogEmailSender; mail.sent = [];
  expect((await call("POST", `/v1/chats/${chat}/messages/${bad.id}/report`, "ann", { reason: "abuse" })).status).toBe(201);
  expect(mail.sent[0]).toMatchObject({ subject: "PickleHeat: reported message" });
  expect(await titles("org")).toContain("A chat message was reported");
  expect(await texts("ann")).not.toContain("you can't play");
  expect(await texts("cy")).toContain("you can't play");
  expect((await call("DELETE", `/v1/chats/${chat}/messages/${bad.id}`, "cy")).status).toBe(403);
  expect((await call("DELETE", `/v1/chats/${chat}/messages/${bad.id}`, "bo")).status).toBe(200);
  expect(await texts("cy")).not.toContain("you can't play");

  await call("POST", "/v1/blocks", "ann", { userId: id.bo });
  await say("bo", "hello again");
  expect(await texts("ann")).not.toContain("hello again");
  expect((await call("POST", "/v1/chats", "bo", { userIds: [id.ann] })).status).toBe(403);
  const g = (await call("POST", "/v1/games", "ann", { date: "2027-03-09", time: "18:00", place: "Main Park", state: "TX" })).body.game;
  expect((await call("GET", "/v1/games", "bo")).body.games.some((x: any) => x.id === g.id)).toBe(false);
  expect((await call("POST", `/v1/games/${g.id}/join`, "bo")).status).toBe(403);
  expect((await call("GET", "/v1/me", "ann")).body.blocked).toEqual([{ id: id.bo, name: "bo" }]);
  expect((await call("DELETE", `/v1/blocks/${id.bo}`, "ann")).body.blocked).toEqual([]);
  expect(await texts("ann")).toContain("hello again");
});

test("deleting an account cancels its games", async () => {
  await call("POST", "/v1/games", "eli", { date: "2027-03-12", time: "18:00", place: "West Park", state: "TX" });
  expect((await call("DELETE", "/v1/me", "eli")).status).toBe(200);
  expect((await db(deps).games.find({ hostId: id.eli }))[0]!.status).toBe("cancelled");
});
