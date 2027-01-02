// Finding a time for a heat: players tap when they can play, the app shows what suits most of them,
// one of them sets the time and place, and everyone gets it. Reminders follow on their own.

import { addDays, localDate, localDateTime, sayWhen, zoneFor } from "../domain/localDate";
import { db } from "../db";
import { HttpError, isoDate, optStr } from "../http";
import type { Deps, PickleHeatEvent, PlayGroup, Round } from "../ports";
import { remindGames } from "./games";
import { clean } from "./safety";
import { canManage, playerInfo } from "./people";
import { notify, postMessage } from "./social";

/** Parts of a day, in order. A choice is "YYYY-MM-DD:part". */
export const PARTS = ["early", "morning", "afternoon", "evening"] as const;
const MAX_DAYS = 14;

export interface TimesView {
  days: string[];
  /** Who can play when, for everyone in the heat who has answered. */
  byPlayer: Record<string, string[]>;
  /** The choices that suit the most players, best first. */
  best: { slot: string; playerIds: string[] }[];
}

/** The days a heat can choose from: what's left of the round, or the coming week when it's running late. */
export function daysFor(round: Round, today: string): string[] {
  const from = today > round.startDate ? today : round.startDate;
  const to = from >= round.endDate ? addDays(from, 6) : round.endDate;
  const out: string[] = [];
  for (let d = from; d <= to && out.length < MAX_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

export function bestTimes(byPlayer: Record<string, string[]>, days: string[]): TimesView["best"] {
  const who = new Map<string, string[]>();
  for (const [p, slots] of Object.entries(byPlayer)) for (const s of slots) if (days.includes(s.slice(0, 10))) who.set(s, [...(who.get(s) ?? []), p]);
  return [...who].map(([slot, playerIds]) => ({ slot, playerIds })).filter((b) => b.playerIds.length > 1)
    .sort((a, b) => b.playerIds.length - a.playerIds.length || a.slot.localeCompare(b.slot)).slice(0, 3);
}

export async function timesView(deps: Deps, ev: PickleHeatEvent, round: Round, group: PlayGroup): Promise<TimesView> {
  const days = daysFor(round, localDate(deps.now(), zoneFor(ev.state)));
  const byPlayer: Record<string, string[]> = {};
  for (const a of await db(deps).availability.find({ groupId: group.id })) if (group.playerIds.includes(a.userId)) byPlayer[a.userId] = a.slots.filter((s) => days.includes(s.slice(0, 10)));
  return { days, byPlayer, best: bestTimes(byPlayer, days) };
}

async function load(deps: Deps, groupId: string, userId: string, managersToo: boolean) {
  const group = await db(deps).groups.get(groupId);
  const ev = group && (await db(deps).events.get(group.eventId)), round = group && (await db(deps).rounds.get(group.roundId));
  if (!group || !ev || !round) throw new HttpError(404, "Heat not found", "not_found");
  if (!group.playerIds.includes(userId) && !(managersToo && (await canManage(deps, ev, userId)))) throw new HttpError(403, "You're not in this heat", "forbidden");
  if (round.status !== "in_progress") throw new HttpError(409, "This round isn't being played right now", "invalid");
  return { group, ev, round };
}

export async function setTimes(deps: Deps, groupId: string, userId: string, slots: unknown): Promise<TimesView> {
  const { group, ev, round } = await load(deps, groupId, userId, false);
  const days = daysFor(round, localDate(deps.now(), zoneFor(ev.state)));
  if (!Array.isArray(slots) || slots.length > MAX_DAYS * PARTS.length) throw new HttpError(422, "Choose times from the list", "invalid");
  const ok = [...new Set(slots.map(String))].filter((s) => days.includes(s.slice(0, 10)) && s[10] === ":" && (PARTS as readonly string[]).includes(s.slice(11))).sort();
  const before = await timesView(deps, ev, round, group);
  await db(deps).availability.put({ id: `${groupId}:${userId}`, groupId, userId, slots: ok });
  const after = await timesView(deps, ev, round, group);
  // The moment a time suits everyone, say so once.
  const all = (v: TimesView) => v.best.find((b) => b.playerIds.length === group.playerIds.length);
  if (!group.play && !all(before) && all(after)) {
    const [day, part] = all(after)!.slot.split(":") as [string, string];
    await postMessage(deps, group.chatId, null, `🎯 Everyone can play ${new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${day}T00:00:00Z`))}, ${part}. Open your heat to set the time and place.`);
  }
  return after;
}

/** Sets, moves or clears when and where a heat plays. */
export async function setPlay(deps: Deps, groupId: string, userId: string, b: any | null): Promise<PlayGroup> {
  const { group, ev } = await load(deps, groupId, userId, true);
  const name = (await playerInfo(deps, [userId]))[userId]?.name.split(" ")[0] ?? "Someone";
  const others = group.playerIds.filter((p) => p !== userId);
  if (!b) {
    if (!group.play) return group;
    const next = { ...group, play: null };
    await db(deps).groups.put(next);
    await postMessage(deps, group.chatId, null, `${name} cleared the time for this heat. Pick a new one in your heat.`);
    await notify(deps, others, { kind: "heat_time", title: "Your heat needs a new time", body: `${ev.name}: ${sayWhen(group.play.at)} is off.`, link: `events/${ev.id}` });
    return next;
  }
  const date = isoDate(b.date, "date"), time = String(b.time ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(422, "Choose a time", "invalid");
  const today = localDate(deps.now(), zoneFor(ev.state));
  if (date < today || date > addDays(today, 60)) throw new HttpError(422, "Choose a day from today on", "invalid");
  const place = clean(optStr(b.place, "place", 120) ?? ev.venue);
  const at = `${date}T${time}`, moved = !!group.play;
  const next: PlayGroup = { ...group, play: { at, place, by: userId } };
  await db(deps).groups.put(next);
  // Unplayed matches follow, so the day offered when entering a score is right.
  for (const m of await db(deps).matches.find({ groupId })) if (m.status === "scheduled") await db(deps).matches.put({ ...m, scheduledAt: `${date}T12:00:00Z` });
  const text = `${sayWhen(at)}${place ? ` · ${place}` : ""}`;
  await postMessage(deps, group.chatId, null, `📅 ${name} ${moved ? "moved the heat to" : "set the heat for"} ${text}`);
  await notify(deps, others, { kind: "heat_time", title: moved ? "Your heat moved" : "Your heat has a time", body: text, link: `events/${ev.id}` });
  return next;
}

/** Hourly. Each reminder goes out once, and only in the daytime where the league is played. */
export async function sendReminders(deps: Deps): Promise<number> {
  let sent = 0;
  const once = async (key: string, to: string[], n: { kind: string; title: string; body: string; link: string }): Promise<void> => {
    if (!to.length || (await db(deps).reminders.get(key))) return;
    await db(deps).reminders.put({ id: key, sentAt: deps.now().toISOString() });
    await notify(deps, to, n);
    sent++;
  };
  await remindGames(deps, once);
  for (const round of await db(deps).rounds.find({ status: "in_progress" })) {
    const ev = await db(deps).events.get(round.eventId);
    if (!ev) continue;
    const zone = zoneFor(ev.state), now = localDateTime(deps.now(), zone), today = now.slice(0, 10), hour = Number(now.slice(11, 13));
    if (hour < 8 || hour >= 21) continue;
    const tomorrow = localDateTime(new Date(deps.now().getTime() + 86_400_000), zone);
    const link = `events/${ev.id}`;
    for (const g of await db(deps).groups.find({ roundId: round.id })) {
      const open = (await db(deps).matches.find({ groupId: g.id })).some((m) => m.status === "scheduled");
      if (!open) continue;
      if (g.play && g.play.at > now && g.play.at <= tomorrow) {
        await once(`play:${g.id}:${g.play.at}`, g.playerIds, { kind: "heat_soon", title: `Your heat plays ${g.play.at.slice(0, 10) === today ? "today" : "tomorrow"}`, body: `${sayWhen(g.play.at)}${g.play.place ? ` · ${g.play.place}` : ""}`, link });
      }
      if (!g.play && today >= addDays(round.startDate, 2) && today < round.endDate) {
        const answered = new Set((await db(deps).availability.find({ groupId: g.id })).filter((a) => a.slots.length).map((a) => a.userId));
        await once(`times:${g.id}`, g.playerIds.filter((p) => !answered.has(p)), { kind: "heat_times", title: "When can you play?", body: `Your Round ${round.number} heat is waiting for your times.`, link });
      }
      const played = g.play && g.play.at < localDateTime(new Date(deps.now().getTime() - 3 * 3_600_000), zone);
      if (played || today >= addDays(round.endDate, -1)) {
        await once(`scores:${g.id}:${g.play?.at ?? ""}`, g.playerIds, { kind: "scores_due", title: "Enter your scores", body: `Round ${round.number} of ${ev.name} still has matches without a score.`, link });
      }
    }
  }
  return sent;
}
