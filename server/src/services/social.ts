// Notifications and chat.

import { db } from "../db";
import { HttpError } from "../http";
import { clean as mask, visibleTo } from "./safety";
import type { Chat, ChatKind, Deps, Device, Message, Notification, PushMessage } from "../ports";

// ---------- notifications ----------

export async function notify(deps: Deps, userIds: string[], n: { kind: string; title: string; body: string; link: string | null }): Promise<void> {
  const now = deps.now().toISOString();
  for (const userId of new Set(userIds)) {
    const doc: Notification = { id: deps.newId(), userId, read: false, createdAt: now, ...n };
    await db(deps).notifications.put(doc);
  }
  await push(deps, [...new Set(userIds)], { title: n.title, body: n.body, link: n.link });
  await emailThem(deps, [...new Set(userIds)], n);
}

/** Words can come from players, so the HTML side is escaped. */
export function emailBody(title: string, line: string, button: string, url: string, footer: string) {
  const text = `${title}\n\n${line}\n\n${url}\n\n${footer}`;
  const h = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0A0F24"><h2 style="margin:0 0 12px">${h(title)}</h2><p style="font-size:16px;line-height:1.5">${h(line)}</p><p><a href="${h(url)}" style="display:inline-block;background:#0A0F24;color:#D4FF3A;padding:14px 22px;border-radius:12px;text-decoration:none;font-weight:700">${h(button)}</a></p><p style="font-size:13px;color:#555">${h(footer)}</p></div>`;
  return { text, html };
}

/** What's worth an email to someone without the iPhone app. Results and chat stay in the app. */
const EMAILED = new Set(["heat_time", "heat_soon", "heat_times", "game_soon", "game_cancelled"]);

/** Never throws: the in-app notification is the record. Only confirmed addresses, and only if the player hasn't turned it off. */
async function emailThem(deps: Deps, userIds: string[], n: { kind: string; title: string; body: string; link: string | null }): Promise<void> {
  if (!EMAILED.has(n.kind)) return;
  for (const id of userIds) {
    try {
      const u = await db(deps).users.get(id);
      if (!u?.email || !u.emailVerified || u.emailUpdates === false || (await db(deps).devices.find({ userId: id })).length) continue;
      await deps.email.send({ to: u.email, subject: n.title, ...emailBody(n.title, n.body, "Open PickleHeat", `${deps.config.webAppUrl}#/${n.link ?? "home"}`, "You get this because you're playing on PickleHeat. Turn these emails off in Profile.") });
    } catch (e) {
      console.error("email failed", (e as Error).message);
    }
  }
}

// ---------- push (iPhone lock screen) ----------

const TOKEN = /^[0-9a-f]{64,200}$/;

/** An iPhone signs up for pushes. A phone belongs to whoever signed in on it last. */
export async function registerDevice(deps: Deps, userId: string, token: string, environment: string): Promise<Device> {
  const id = token.trim().toLowerCase();
  if (!TOKEN.test(id)) throw new HttpError(422, "That isn't a device token", "invalid");
  const mine = await db(deps).devices.find({ userId });
  // Keep the newest few, so an old phone doesn't hold a slot forever.
  for (const old of mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(9)) await db(deps).devices.delete(old.id);
  const device: Device = { id, userId, platform: "ios", environment: environment === "sandbox" ? "sandbox" : "production", createdAt: deps.now().toISOString() };
  await db(deps).devices.put(device);
  return device;
}

/** Sign-out on that phone: stop sending it this player's notifications. */
export async function unregisterDevice(deps: Deps, userId: string, token: string): Promise<void> {
  const d = await db(deps).devices.get(token.trim().toLowerCase());
  if (d && d.userId === userId) await db(deps).devices.delete(d.id);
}

/** Sends a push to every phone these players use. Never throws: the in-app notification is the record. */
export async function push(deps: Deps, userIds: string[], m: PushMessage): Promise<void> {
  try {
    for (const userId of userIds) {
      const devices = await db(deps).devices.find({ userId });
      if (!devices.length) continue;
      const badge = (await db(deps).notifications.find({ userId, read: false })).length;
      const gone = await deps.push.send(devices, { ...m, badge });
      for (const id of gone) await db(deps).devices.delete(id);
    }
  } catch {
    /* pushes are best-effort */
  }
}

export async function listNotifications(deps: Deps, userId: string): Promise<Notification[]> {
  const all = await db(deps).notifications.find({ userId });
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
}

export async function markRead(deps: Deps, userId: string, ids: string[] | null): Promise<number> {
  let n = 0;
  for (const x of await db(deps).notifications.find({ userId, read: false })) {
    if (ids && !ids.includes(x.id)) continue;
    await db(deps).notifications.put({ ...x, read: true });
    n++;
  }
  return n;
}

// ---------- chat ----------

export async function createChat(deps: Deps, c: { kind: ChatKind; title: string; memberIds: string[]; eventId?: string | null; groupId?: string | null; clubId?: string | null }): Promise<Chat> {
  const chat: Chat = {
    id: deps.newId(),
    kind: c.kind,
    title: c.title,
    eventId: c.eventId ?? null,
    groupId: c.groupId ?? null,
    clubId: c.clubId ?? null,
    memberIds: [...new Set(c.memberIds)],
    lastMessageAt: null,
    createdAt: deps.now().toISOString(),
  };
  await db(deps).chats.put(chat);
  return chat;
}

export async function addChatMembers(deps: Deps, chatId: string, userIds: string[]): Promise<void> {
  const chat = await db(deps).chats.get(chatId);
  if (!chat) return;
  const next = [...new Set([...chat.memberIds, ...userIds])];
  if (next.length !== chat.memberIds.length) await db(deps).chats.put({ ...chat, memberIds: next });
}

export async function removeChatMember(deps: Deps, chatId: string, userId: string): Promise<void> {
  const chat = await db(deps).chats.get(chatId);
  if (!chat) return;
  await db(deps).chats.put({ ...chat, memberIds: chat.memberIds.filter((m) => m !== userId) });
}

export async function postMessage(deps: Deps, chatId: string, userId: string | null, text: string): Promise<Message> {
  const chat = await db(deps).chats.get(chatId);
  if (!chat) throw new HttpError(404, "Chat not found", "not_found");
  if (userId && !chat.memberIds.includes(userId)) throw new HttpError(403, "You're not in this chat", "forbidden");
  const words = text.trim().slice(0, 2000), clean = userId ? mask(words) : words;
  if (!clean) throw new HttpError(422, "Message is empty", "invalid");
  // Keep ids sortable by time so "after" queries and ordering are simple. Two messages in the same
  // millisecond would sort at random, so each one is at least 1 ms after the chat's last.
  const now = new Date(Math.max(deps.now().getTime(), (Date.parse(chat.lastMessageAt ?? "") || 0) + 1));
  const m: Message = { id: `${now.getTime().toString(36).padStart(10, "0")}-${deps.newId().slice(0, 8)}`, chatId, userId, text: clean, createdAt: now.toISOString(), reactions: {} };
  await db(deps).messages.put(m);
  await db(deps).chats.put({ ...chat, lastMessageAt: m.createdAt });
  if (userId) {
    await markChatRead(deps, chatId, userId, m.createdAt);
    // Chat messages reach the lock screen too (no entry in the notification list: the chat badge covers that).
    const sender = (await db(deps).users.get(userId))?.name.split(" ")[0] ?? "Someone";
    const blockers = new Set((await db(deps).blocks.find({ blockedId: userId })).map((b) => b.userId));
    await push(deps, chat.memberIds.filter((id) => id !== userId && !blockers.has(id)), { title: chat.title, body: `${sender}: ${clean.slice(0, 140)}`, link: `chats/${chat.id}` });
  }
  return m;
}

export async function react(deps: Deps, chatId: string, messageId: string, userId: string, emoji: string): Promise<Message> {
  const chat = await db(deps).chats.get(chatId);
  if (!chat || !chat.memberIds.includes(userId)) throw new HttpError(403, "You're not in this chat", "forbidden");
  const m = await db(deps).messages.get(messageId);
  if (!m || m.chatId !== chatId) throw new HttpError(404, "Message not found", "not_found");
  const e = emoji.trim().slice(0, 8);
  if (!e) throw new HttpError(422, "Pick an emoji", "invalid");
  const who = new Set(m.reactions[e] ?? []);
  if (who.has(userId)) who.delete(userId);
  else who.add(userId);
  const reactions = { ...m.reactions, [e]: [...who] };
  if (!who.size) delete reactions[e];
  const updated = { ...m, reactions };
  await db(deps).messages.put(updated);
  return updated;
}

export async function markChatRead(deps: Deps, chatId: string, userId: string, at: string): Promise<void> {
  await db(deps).reads.put({ id: `${chatId}:${userId}`, chatId, userId, at });
}

export async function messages(deps: Deps, chatId: string, userId: string, after: string | null): Promise<Message[]> {
  const chat = await db(deps).chats.get(chatId);
  if (!chat) throw new HttpError(404, "Chat not found", "not_found");
  if (!chat.memberIds.includes(userId)) throw new HttpError(403, "You're not in this chat", "forbidden");
  const all = (await db(deps).messages.find({ chatId })).sort((a, b) => a.id.localeCompare(b.id)).filter(await visibleTo(deps, userId));
  const list = after ? all.filter((m) => m.createdAt > after) : all.slice(-200);
  if (all.length) await markChatRead(deps, chatId, userId, all[all.length - 1].createdAt);
  return list;
}

export interface ChatSummary {
  chat: Chat;
  lastMessage: Message | null;
  unread: number;
}

export async function myChats(deps: Deps, userId: string): Promise<ChatSummary[]> {
  const chats = await db(deps).chats.find({ memberIds: [userId] });
  const out: ChatSummary[] = [], visible = await visibleTo(deps, userId);
  for (const chat of chats) {
    const msgs = (await db(deps).messages.find({ chatId: chat.id })).sort((a, b) => a.id.localeCompare(b.id)).filter(visible);
    const read = await db(deps).reads.get(`${chat.id}:${userId}`);
    const unread = msgs.filter((m) => m.userId !== userId && (!read || m.createdAt > read.at)).length;
    out.push({ chat, lastMessage: msgs[msgs.length - 1] ?? null, unread });
  }
  return out.sort((a, b) => (b.chat.lastMessageAt ?? b.chat.createdAt).localeCompare(a.chat.lastMessageAt ?? a.chat.createdAt));
}

export async function unreadCounts(deps: Deps, userId: string): Promise<{ notifications: number; chats: number }> {
  const notifications = (await db(deps).notifications.find({ userId, read: false })).length;
  const chats = (await myChats(deps, userId)).reduce((s, c) => s + (c.unread > 0 ? 1 : 0), 0);
  return { notifications, chats };
}
