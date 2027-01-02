// Keeping chat safe: report, block, remove, and a word filter. Apple asks for all four in apps with chat.

import { db } from "../db";
import { HttpError, oneOf, optStr } from "../http";
import type { Deps, Message, Report, User } from "../ports";
import { canManage, clubRole } from "./people";
import { emailBody, notify } from "./social";

const WORDS = /\b(fuck\w*|motherfuck\w*|shit\w*|bitch\w*|cunts?|assholes?|dickheads?|whores?|sluts?|fagg?ots?|nigg\w+|retards?|kikes?|spics?|chinks?)\b/gi;

/** Masks slurs and strong language: first letter, then dots. */
export const clean = (text: string): string => text.replace(WORDS, (w) => w[0] + "•".repeat(w.length - 1));

export async function blockedBy(deps: Deps, userId: string): Promise<Set<string>> {
  return new Set((await db(deps).blocks.find({ userId })).map((b) => b.blockedId));
}

export async function blockedEitherWay(deps: Deps, a: string, b: string): Promise<boolean> {
  return !!((await db(deps).blocks.get(`${a}:${b}`)) || (await db(deps).blocks.get(`${b}:${a}`)));
}

export async function blockUser(deps: Deps, user: User, blockedId: string): Promise<void> {
  if (blockedId === user.id) throw new HttpError(422, "You can't block yourself", "invalid");
  if (!(await db(deps).users.get(blockedId))) throw new HttpError(404, "Player not found", "not_found");
  await db(deps).blocks.put({ id: `${user.id}:${blockedId}`, userId: user.id, blockedId, createdAt: deps.now().toISOString() });
}

export const unblockUser = (deps: Deps, userId: string, blockedId: string): Promise<void> => db(deps).blocks.delete(`${userId}:${blockedId}`);

async function inChat(deps: Deps, chatId: string, messageId: string, userId: string) {
  const chat = await db(deps).chats.get(chatId);
  if (!chat || !chat.memberIds.includes(userId)) throw new HttpError(403, "You're not in this chat", "forbidden");
  const m = await db(deps).messages.get(messageId);
  if (!m || m.chatId !== chatId) throw new HttpError(404, "Message not found", "not_found");
  return { chat, m };
}

/** Whoever runs the event or club a chat belongs to. */
async function runsChat(deps: Deps, chat: { eventId: string | null; clubId: string | null }, userId: string): Promise<boolean> {
  if (chat.eventId) {
    const ev = await db(deps).events.get(chat.eventId);
    return !!ev && (await canManage(deps, ev, userId));
  }
  const role = await clubRole(deps, chat.clubId, userId);
  return role === "owner" || role === "admin";
}

export async function canModerate(deps: Deps, chatId: string, userId: string): Promise<boolean> {
  const chat = await db(deps).chats.get(chatId);
  return !!chat && runsChat(deps, chat, userId);
}

/** The reporter stops seeing it, the organizer is told, and a copy goes to PickleHeat support. */
export async function reportMessage(deps: Deps, chatId: string, messageId: string, user: User, b: any): Promise<Report> {
  const { chat, m } = await inChat(deps, chatId, messageId, user.id);
  if (!m.userId || m.userId === user.id) throw new HttpError(422, "You can't report this message", "invalid");
  const id = `${messageId}:${user.id}`, before = await db(deps).reports.get(id);
  if (before) return before;
  const r: Report = { id, messageId, chatId, reporterId: user.id, aboutId: m.userId, text: m.text, reason: oneOf(b.reason ?? "other", "reason", ["abuse", "spam", "other"] as const), note: optStr(b.note, "note", 500) ?? "", createdAt: deps.now().toISOString() };
  await db(deps).reports.put(r);
  const ev = chat.eventId ? await db(deps).events.get(chat.eventId) : null;
  const runs = ev ? [ev.organizerId] : chat.clubId ? (await db(deps).members.find({ clubId: chat.clubId })).filter((x) => x.role !== "member").map((x) => x.userId) : [];
  await notify(deps, runs.filter((x) => x !== user.id && x !== m.userId), { kind: "report", title: "A chat message was reported", body: `In ${chat.title}. You can remove it if it breaks your rules.`, link: `chats/${chat.id}` });
  const mail = emailBody("A chat message was reported", `Reason: ${r.reason}. Chat: ${chat.title} (${chat.id}). Message ${m.id} by player ${m.userId}: "${m.text}". Reported by player ${user.id}. ${r.note}`, "Open PickleHeat", deps.config.webAppUrl, "Please look at this within 24 hours.");
  await deps.email.send({ to: deps.config.supportEmail, subject: "PickleHeat: reported message", ...mail }).catch((e) => console.error("report email failed", (e as Error).message));
  return r;
}

export async function removeMessage(deps: Deps, chatId: string, messageId: string, user: User): Promise<void> {
  const { chat, m } = await inChat(deps, chatId, messageId, user.id);
  if (m.userId !== user.id && !(m.userId && (await runsChat(deps, chat, user.id)))) throw new HttpError(403, "You can only remove your own messages", "forbidden");
  await db(deps).messages.delete(m.id);
}

/** Messages this player should see: none from people they blocked, none they reported. */
export async function visibleTo(deps: Deps, userId: string): Promise<(m: Message) => boolean> {
  const blocked = await blockedBy(deps, userId), reported = new Set((await db(deps).reports.find({ reporterId: userId })).map((r) => r.messageId));
  return (m) => !(m.userId && blocked.has(m.userId)) && !reported.has(m.id);
}
