// DUPR gets the day a match was played, on the court's calendar.
import { beforeAll, expect, test } from "bun:test";
import { handle } from "../src/app";
import { buildDeps } from "../src/deps";
import { MemoryStore } from "../src/adapters/memoryStore";
import { MockDuprProvider } from "../src/adapters/dupr";
import { localDate, zoneFor } from "../src/domain/localDate";
import { seedDemo } from "../src/demo/seed";
import type { Deps } from "../src/ports";

let deps: Deps, demo: string, chen: string, id: string;
let clock: Date | null = null;
async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await handle(new Request("http://api.test" + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const score = (playedOn?: string) => call("POST", `/v1/matches/${id}/score`, demo, { games: [{ us: 11, them: 6 }], playedOn });

beforeAll(async () => {
  deps = buildDeps({ PUBLIC_BASE_URL: "http://api.test", JWT_SECRET: "x".repeat(40), ALLOW_DEV_AUTH: "true" }, new MemoryStore());
  const now = deps.now;
  deps.now = () => clock ?? now();
  await seedDemo(deps);
  const as = async (slug: string) => (await call("POST", "/v1/auth/apple", undefined, { identityToken: `dev:${slug}`, name: slug })).body.token as string;
  demo = await as("demo");
  chen = await as("chen");
  const t = new URL((await call("POST", "/v1/dupr/connect-session", demo, { client: "app" })).body.url).searchParams.get("t")!;
  await call("POST", "/v1/dupr/link", t, { userToken: "mock-demo", refreshToken: "refresh-demo" });
  id = (await call("GET", "/v1/me/live", demo)).body.items.find((i: any) => i.match.status === "scheduled" && i.eventName === "Sunrise Heat Climb").match.id;
});

test("an evening in Texas is still that day, summer and winter", () => {
  expect(localDate(new Date("2026-12-30T01:30:00Z"), zoneFor("TX"))).toBe("2026-12-29");
  expect(localDate(new Date("2026-07-02T04:30:00Z"), zoneFor("tx"))).toBe("2026-07-01");
  expect(localDate(new Date("2026-12-30T07:30:00Z"), zoneFor("CA"))).toBe("2026-12-29");
  expect(zoneFor("")).toBe("America/Chicago");
});

test("every state and DC has a zone", async () => {
  const src = await Bun.file(`${import.meta.dir}/../src/domain/localDate.ts`).text();
  const codes = [...src.matchAll(/": "([A-Z ]+)"/g)].flatMap((m) => m[1]!.split(" "));
  expect(codes.length).toBe(51);
  expect(new Set(codes).size).toBe(51);
});

test("bad and future dates are refused", async () => {
  for (const d of ["2026-02-30", "yesterday", "2999-01-01", "2001-01-01"]) expect((await score(d)).status).toBe(422);
});

test("without a date, it's today at the court, even at 9pm", async () => {
  clock = new Date(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) + "T03:00:00Z");
  const r = await score();
  expect(r.body.match.playedOn).toBe(new Date(clock.getTime() - 86_400_000).toISOString().slice(0, 10));
  clock = null;
});

test("the date entered with the score is what DUPR gets, days later", async () => {
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  expect((await score(day)).body.match.playedOn).toBe(day);
  const edited = await call("POST", `/v1/matches/${id}/score`, chen, { games: [{ us: 11, them: 7 }] });
  expect(edited.body.match.playedOn).toBe(day); // a correction keeps it
  const sent = await call("POST", `/v1/matches/${id}/dupr/submit`, chen);
  expect(sent.body).toMatchObject({ match: { duprStatus: "submitted" } });
  expect((deps.dupr as MockDuprProvider).uploads.find((u) => u.externalId.startsWith(`${id}@`))?.playedOn).toBe(day);
  expect((await call("DELETE", `/v1/matches/${id}/score`, chen)).body.match.playedOn).toBeNull();
});
