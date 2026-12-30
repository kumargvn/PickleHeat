// End-to-end test against DUPR UAT, through the same adapter the app uses.
//   bun run dupr:uat JMQ25O,4ENDVG,90ZK4K,G7Q40M 5651742373
// Creates a few matches between the test players and deletes every one of them, even after a failure.
import { DuprHttpProvider } from "../src/adapters/dupr";
import { localDate } from "../src/domain/localDate";
import type { DuprMatchUpload } from "../src/ports";

const players = (process.argv[2] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const clubId = process.argv[3]?.trim();
const { DUPR_ENV, DUPR_CLIENT_KEY, DUPR_CLIENT_SECRET } = process.env;
if (DUPR_ENV !== "uat") throw new Error("This test only runs with DUPR_ENV=uat");
if (!DUPR_CLIENT_KEY || !DUPR_CLIENT_SECRET) throw new Error("Set DUPR_CLIENT_KEY and DUPR_CLIENT_SECRET first");
if (players.length !== 4) throw new Error("Give four DUPR IDs, separated by commas");

const keys = { env: "uat" as const, clientKey: DUPR_CLIENT_KEY.trim(), clientSecret: DUPR_CLIENT_SECRET.trim() };
const partner = new DuprHttpProvider(keys);
const raw = (path: string, method: string, body?: unknown): Promise<any> => (partner as any).partnerCall(path, method, body);

const run = Date.now();
const today = localDate(new Date(), "America/Chicago");
const [a, b, c, d] = players as [string, string, string, string];
const doubles = (tag: string): DuprMatchUpload => ({
  clubId: tag.startsWith("club") ? clubId : null,
  externalId: `uat-${run}-${tag}`, eventName: "PickleHeat UAT test", playedOn: today, location: "Leander, TX", format: "doubles",
  teamA: { duprIds: [a, b], games: [11, 9, 11] }, teamB: { duprIds: [c, d], games: [7, 11, 8] },
});
const singles = (tag: string): DuprMatchUpload => ({ ...doubles(tag), format: "singles", teamA: { duprIds: [a], games: [11] }, teamB: { duprIds: [c], games: [6] } });

let failed = 0;
const open = new Map<string, DuprHttpProvider>();
async function step(name: string, fn: () => Promise<string | void>): Promise<void> {
  try {
    console.log(`PASS  ${name}${((s) => (s ? `: ${s}` : ""))(await fn())}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${(e as Error).message}`);
  }
}
async function create(p: DuprHttpProvider, m: DuprMatchUpload): Promise<string> {
  const id = await p.uploadMatch(m);
  open.set(id, p);
  return id;
}
async function remove(id: string): Promise<void> {
  await open.get(id)!.deleteMatch(id);
  open.delete(id);
}
async function refused(p: Promise<unknown>): Promise<string> {
  const err = await p.then(() => null, (e) => e as Error);
  if (!err) throw new Error("DUPR accepted it");
  return err.message;
}

await step("keys accepted", () => partner.checkKeys());
await step("wrong secret refused", () => refused(new DuprHttpProvider({ ...keys, clientSecret: "wrong" }).checkKeys()));
for (const id of players) {
  await step(`player ${id}`, async () => {
    const r = (await raw(`/user/v1.0/${id}`, "GET")).result ?? {};
    if (!r.fullName) throw new Error("no name returned");
    return `${r.fullName}, doubles ${r.ratings?.doubles}, singles ${r.ratings?.singles}`;
  });
}

for (const [label, p] of [["partner", partner], ...(clubId ? [["club", partner]] : [])] as [string, DuprHttpProvider][]) {
  let id = "";
  await step(`${label} doubles: send`, async () => void (id = await create(p, doubles(`${label}-d`))));
  if (id) {
    await step(`${label} doubles: same identifier refused`, async () => {
      const again = await p.uploadMatch(doubles(`${label}-d`)).then((x) => (open.set(x, p), x), (e) => e as Error);
      if (!(again instanceof Error)) throw new Error("DUPR accepted a repeat");
      return again.message;
    });
    await step(`${label} doubles: corrected in place`, async () => {
      await p.updateMatch(id, { ...doubles(`${label}-d`), teamB: { duprIds: [c, d], games: [4, 11, 6] } });
      // Read it back: DUPR has to show the new score on the same match.
      const code = id.split("|")[0]!;
      const hits = (await raw("/match/history/search", "POST", { duprId: a, eventFormat: ["SINGLES", "DOUBLES"], startDate: Math.floor(run / 1000) - 7 * 86_400, endDate: Math.floor(run / 1000) + 86_400, limit: 25, offset: 0 }));
      const scores: string[] = [];
      for (const e of hits.results ?? hits.result?.results ?? []) {
        const full = (await raw(`/match/v1.0/${e.matchId}`, "GET")).result ?? {};
        scores.push((full.teams ?? []).map((t: any) => [t.game1, t.game2, t.game3].join("/")).join(" v "));
      }
      if (!scores.some((s) => s.includes("4/11/6"))) throw new Error(`accepted, but the new score isn't there (code ${/^\d+$/.test(code) ? "numeric" : "text"}): ${scores.join(" | ")}`);
      return scores.find((s) => s.includes("4/11/6"));
    });
    await step(`${label} doubles: take back`, () => remove(id));
    await step(`${label} doubles: corrected score re-sent`, async () => void (id = await create(p, { ...doubles(`${label}-d2`), teamB: { duprIds: [c, d], games: [5, 11, 8] } })));
  }
  await step(`${label} singles: send`, async () => void (await create(p, singles(`${label}-s`))));
}

await step("history reads the matches back", async () => {
  const history = await partner.matchHistory({ duprId: a } as never);
  const found = (await raw("/match/history/search", "POST", { duprId: a, eventFormat: ["SINGLES", "DOUBLES"], startDate: Math.floor(run / 1000) - 7 * 86_400, endDate: Math.floor(run / 1000) + 86_400, limit: 25, offset: 0 }));
  const n = (found.results ?? found.result?.results ?? []).length;
  return `${n} found by search, ${history.length} usable for form`;
});
await step("rating updates: subscribe, unsubscribe, subscribe again", async () => {
  await partner.subscribePlayer(a);
  await partner.unsubscribePlayer(a);
  await partner.subscribePlayer(a);
});
await step("webhook format", async () => JSON.stringify((await raw("/v1.0/webhook/schema/RATING", "GET")).result ?? {}).slice(0, 1500));
await step("clean up: delete every test match", async () => {
  const n = open.size;
  let last: string[] = [];
  // DUPR sometimes times out on a delete, so try a few times.
  for (let round = 0; round < 4 && open.size; round++) {
    if (round) await new Promise((r) => setTimeout(r, 5_000));
    last = [];
    for (const id of [...open.keys()]) await remove(id).catch((e) => last.push((e as Error).message));
  }
  if (open.size) throw new Error(`${open.size} not confirmed deleted: ${last.join(" | ")}`);
  return `${n} deleted`;
});
await step("no test matches left from any run", async () => {
  const left = new Map<string, any>();
  const day = 86_400;
  for (const id of players) {
    const found = await raw("/match/history/search", "POST", { duprId: id, eventFormat: ["SINGLES", "DOUBLES"], startDate: Math.floor(run / 1000) - 7 * day, endDate: Math.floor(run / 1000) + day, limit: 25, offset: 0 });
    for (const e of found.results ?? found.result?.results ?? []) left.set(String(e.matchId), e);
  }
  const notes: string[] = [];
  for (const [matchId, e] of left) {
    const full = (await raw(`/match/v1.0/${matchId}`, "GET")).result ?? {};
    const identifier = String(full.externalId || e.externalId || full.identifier || "");
    const event = String(full.eventName ?? full.league ?? full.event ?? "");
    const matchCode = String(full.matchCode ?? e.matchCode ?? matchId);
    if (!identifier.startsWith("uat-")) { notes.push(`kept ${matchId} "${event}" (identifier "${identifier}", fields ${Object.keys({ ...e, ...full }).join(",")})`); continue; }
    notes.push(await raw("/match/v1.0/delete", "DELETE", { matchCode, identifier }).then(() => `deleted ${identifier}`, (x) => `could not delete ${identifier}: ${(x as Error).message}`));
  }
  if (notes.some((n) => !n.startsWith("deleted"))) throw new Error(notes.join(" | "));
  return notes.join(", ") || "none";
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
