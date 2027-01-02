// Open play: one-off games. Someone posts a time and a court, others take the open spots.

import { addDays, localDate, localDateTime, sayWhen, zoneFor } from "../domain/localDate";
import { distanceMiles } from "../domain/recommend";
import { db } from "../db";
import { HttpError, isoDate, oneOf, optNumIn, optStr, str } from "../http";
import type { Deps, Game, User } from "../ports";
import { playerInfo, ratingOf, type PlayerInfo } from "./people";
import { blockedEitherWay, clean } from "./safety";
import { addChatMembers, createChat, notify, postMessage, removeChatMember } from "./social";

const isOver = (deps: Deps, g: Game) => g.at < localDateTime(new Date(deps.now().getTime() - 2 * 3_600_000), zoneFor(g.state));
const link = (g: Game) => `games/${g.id}`;
const where = (g: Game) => `${sayWhen(g.at)} · ${g.place}`;

async function requireGame(deps: Deps, id: string): Promise<Game> {
  const g = await db(deps).games.get(id);
  if (!g) throw new HttpError(404, "Game not found", "not_found");
  return g;
}

export async function createGame(deps: Deps, user: User, b: any): Promise<Game> {
  const state = str(b.state, "state", 40), date = isoDate(b.date, "date"), time = String(b.time ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(422, "Choose a time", "invalid");
  const now = localDateTime(deps.now(), zoneFor(state)), at = `${date}T${time}`;
  if (at <= now || date > addDays(now.slice(0, 10), 60)) throw new HttpError(422, "Choose a time in the next 60 days", "invalid");
  const spots = optNumIn(b.spots, "spots", 2, 16) ?? 4;
  if (!Number.isInteger(spots)) throw new HttpError(422, "Choose a whole number of players", "invalid");
  const minRating = optNumIn(b.minRating, "minRating", 1, 8), maxRating = optNumIn(b.maxRating, "maxRating", 1, 8);
  if (minRating != null && maxRating != null && minRating > maxRating) throw new HttpError(422, "Min DUPR is higher than max", "invalid");
  const mine = (await db(deps).games.find({ hostId: user.id, status: "open" })).filter((g) => !isOver(deps, g));
  if (mine.length >= 10) throw new HttpError(409, "You have 10 games coming up. Cancel one before you post another.", "too_many");
  const game: Game = {
    id: deps.newId(), hostId: user.id, playerIds: [user.id], at, place: clean(str(b.place, "place", 120)), city: clean(optStr(b.city, "city", 80) ?? ""), state,
    format: oneOf(b.format ?? "doubles", "format", ["doubles", "mixed", "singles"] as const), spots, minRating, maxRating,
    note: clean(optStr(b.note, "note", 500) ?? ""), chatId: "", status: "open", createdAt: deps.now().toISOString(),
  };
  game.chatId = (await createChat(deps, { kind: "group", title: `Open play · ${sayWhen(at)}`, memberIds: [user.id] })).id;
  await db(deps).games.put(game);
  return game;
}

/** Games to show this player: their own, and open ones near them. Nobody's home area is given out. */
export async function listGames(deps: Deps, user: User): Promise<{ games: Game[]; players: Record<string, PlayerInfo> }> {
  const out: Game[] = [];
  for (const g of await db(deps).games.find({ status: "open" })) {
    if (isOver(deps, g)) continue;
    if (!g.playerIds.includes(user.id)) {
      if (g.playerIds.length >= g.spots || (await blockedEitherWay(deps, user.id, g.hostId))) continue;
      const host = await db(deps).users.get(g.hostId);
      if (host?.lat != null && host.lng != null && user.lat != null && user.lng != null && distanceMiles(user.lat, user.lng, host.lat, host.lng) > user.maxDistanceMiles) continue;
    }
    out.push(g);
  }
  out.sort((a, b) => a.at.localeCompare(b.at));
  const shown = out.slice(0, 50);
  return { games: shown.map((g) => view(g, user.id)), players: await playerInfo(deps, shown.flatMap((g) => g.playerIds)) };
}

/** The chat is for people in the game. */
const view = (g: Game, userId: string): Game => (g.playerIds.includes(userId) ? g : { ...g, chatId: "" });

export async function oneGame(deps: Deps, id: string, userId: string) {
  const g = await requireGame(deps, id);
  return { game: view(g, userId), players: await playerInfo(deps, g.playerIds) };
}

export async function joinGame(deps: Deps, id: string, user: User) {
  const g = await requireGame(deps, id);
  if (g.playerIds.includes(user.id)) return oneGame(deps, id, user.id);
  if (g.status !== "open" || isOver(deps, g)) throw new HttpError(409, "This game isn't open anymore", "closed");
  if (await blockedEitherWay(deps, user.id, g.hostId)) throw new HttpError(403, "You can't join this game", "forbidden");
  if (g.playerIds.length >= g.spots) throw new HttpError(409, "This game just filled up", "full");
  if (g.minRating != null || g.maxRating != null) {
    const r = await ratingOf(deps, user.id, g.format === "singles");
    if (r == null) throw new HttpError(409, "This game needs a DUPR rating, and yours isn't set yet", "rating");
    if ((g.minRating != null && r < g.minRating) || (g.maxRating != null && r > g.maxRating)) throw new HttpError(409, `This game is for DUPR ${g.minRating ?? "any"} to ${g.maxRating ?? "any"}. Yours is ${r.toFixed(2)}.`, "rating");
  }
  const next = { ...g, playerIds: [...g.playerIds, user.id] };
  await db(deps).games.put(next);
  await addChatMembers(deps, g.chatId, [user.id]);
  const first = user.name.split(" ")[0], full = next.playerIds.length >= next.spots;
  await postMessage(deps, g.chatId, null, `${first} is in. ${full ? "That's everyone. See you on the court!" : `${next.spots - next.playerIds.length} to go.`}`);
  await notify(deps, full ? g.playerIds : [g.hostId], { kind: "game_joined", title: full ? "Your game is full" : `${first} joined your game`, body: where(g), link: link(g) });
  return oneGame(deps, id, user.id);
}

/** Leaving frees the spot. When the host leaves, the game is off. */
export async function leaveGame(deps: Deps, id: string, user: User) {
  const g = await requireGame(deps, id);
  if (!g.playerIds.includes(user.id)) throw new HttpError(403, "You're not in this game", "forbidden");
  if (g.status !== "open") return oneGame(deps, id, user.id);
  const others = g.playerIds.filter((p) => p !== user.id), first = user.name.split(" ")[0];
  if (g.hostId === user.id) {
    await db(deps).games.put({ ...g, status: "cancelled" });
    await postMessage(deps, g.chatId, null, `${first} cancelled this game.`);
    await notify(deps, others, { kind: "game_cancelled", title: "Your game is cancelled", body: where(g), link: link(g) });
  } else {
    await db(deps).games.put({ ...g, playerIds: others });
    await removeChatMember(deps, g.chatId, user.id);
    await postMessage(deps, g.chatId, null, `${first} can't make it. A spot is open.`);
    await notify(deps, [g.hostId], { kind: "game_left", title: `${first} left your game`, body: where(g), link: link(g) });
  }
  return oneGame(deps, id, user.id);
}

/** Hourly: one reminder in the day before each game, in the daytime there. */
export async function remindGames(deps: Deps, once: (key: string, to: string[], n: { kind: string; title: string; body: string; link: string }) => Promise<void>): Promise<void> {
  for (const g of await db(deps).games.find({ status: "open" })) {
    const zone = zoneFor(g.state), now = localDateTime(deps.now(), zone), hour = Number(now.slice(11, 13));
    if (hour < 8 || hour >= 21 || g.playerIds.length < 2) continue;
    if (g.at > now && g.at <= localDateTime(new Date(deps.now().getTime() + 86_400_000), zone)) {
      await once(`game:${g.id}`, g.playerIds, { kind: "game_soon", title: `Your game is ${g.at.slice(0, 10) === localDate(deps.now(), zone) ? "today" : "tomorrow"}`, body: where(g), link: link(g) });
    }
  }
}
