// PickleHeat web app. Same API as the iPhone app. Entry fees and organizer payouts happen here
// (the iPhone app sends people to this website for payments).

import { qrSvg } from "./qr.js";

const cfg = window.PICKLEHEAT_CONFIG ?? {};
const LIVE = !!cfg.PICKLEHEAT_API_URL;
const TOKEN_KEY = LIVE ? "pickleheat-token" : "pickleheat-demo-token";
const view = document.getElementById("view");
const state = { me: null, form: null, recs: null, discover: null, events: [], eventsTab: "discover", eventTab: {}, roundSel: {}, poll: null };

// ---------- transport ----------
let demoReady = null;
function loadDemo() {
  demoReady ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "demo-api.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Couldn't load the demo"));
    document.head.appendChild(s);
  });
  return demoReady;
}

const store = {
  get() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set(v) { try { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } },
};

class ApiError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }

async function api(method, path, body) {
  const token = store.get();
  let status, text;
  if (LIVE) {
    const res = await fetch(cfg.PICKLEHEAT_API_URL.replace(/\/$/, "") + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body != null ? JSON.stringify(body) : undefined,
    });
    status = res.status;
    text = await res.text();
  } else {
    await loadDemo();
    const r = await globalThis.PickleHeatDemo.call(method, path, body != null ? JSON.stringify(body) : null, token);
    status = r.status;
    text = r.body;
  }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (status < 200 || status >= 300) {
    if (status === 401) store.set(null);
    throw new ApiError(data?.error ?? `Something went wrong (${status})`, status, data?.code);
  }
  return data;
}

// ---------- helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const r2 = (x) => (x == null ? "—" : Number(x).toFixed(2));
const money = (c) => `$${(c / 100).toFixed(c % 100 === 0 ? 0 : 2)}`;
const pretty = (d) => (d ? new Date(d.slice(0, 10) + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "");
/** Today where the player is, as YYYY-MM-DD. */
const localToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const ago = (iso) => {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
const labelColor = (l) => (l === "Hot" || l === "Rising" ? "var(--lime)" : l === "Steady" ? "var(--text)" : "var(--coral)");
const STATUS = { draft: "Draft", open: "Registration open", closed: "Registration closed", in_progress: "In progress", completed: "Completed" };
const ENTRY = { pending_payment: "Payment due", confirmed: "Registered", waitlisted: "Waitlist", withdrawn: "Withdrawn", refunded: "Refunded" };
const STYLE = { flex_ladder: "Heat Climb", scramble: "Wildfire Mixer", round_robin: "Round robin", pools_playoffs: "Pools + playoffs", single_elim: "Single elimination", double_elim: "Double elimination" };
const BLURB = {
  flex_ladder: "Sign up solo. Each round you're placed in a heat of 4 near your level and play rotating partners. Win your heat to climb; last place drops a heat.",
  scramble: "Sign up solo. A new heat and new partners every round. Standings by total games won.",
  round_robin: "Fixed teams. Everyone plays everyone.",
  pools_playoffs: "Fixed teams. Pools first, then a playoff bracket.",
  single_elim: "Fixed teams. Lose once and you're out.",
  double_elim: "Fixed teams. Lose twice and you're out, with a grand final.",
};
const FORMAT = { doubles: "Doubles", mixed: "Mixed", singles: "Singles", mlp: "MLP teams", trips: "Trips" };
const TEAM_SIZE = { singles: 1, doubles: 2, mixed: 2, trips: 3, mlp: 4 };
const individual = (s) => s === "flex_ladder" || s === "scramble";
const teamSize = (e) => (individual(e.style) ? 1 : TEAM_SIZE[e.format]);
const isPaid = (e) => e.feeCents > 0 || (e.memberFeeCents ?? 0) > 0;
const range = (e) => (e.minRating != null && e.maxRating != null ? `${r2(e.minRating)}–${r2(e.maxRating)}` : e.minRating != null ? `${r2(e.minRating)}+` : e.maxRating != null ? `up to ${r2(e.maxRating)}` : "Open");
const first = (players, id) => (players[id]?.name ?? "Player").split(" ")[0];
const fullName = (players, id) => players[id]?.name ?? "Player";
const ratingLine = (p) => (p?.rating == null ? "No DUPR" : p.reliability != null ? `${r2(p.rating)} · ${Math.round(p.reliability)}%` : r2(p.rating));
const initials = (p) => (p?.name ?? "?").split(" ").slice(0, 2).map((x) => x[0]).join("");
const avatar = (p, size = 34) => `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${size * 0.38}px" aria-hidden="true">${esc(initials(p))}</span>`;
const tile = (txt, color) => `<span class="tile" style="background:${color}">${txt}</span>`;
const pill = (txt, fg = "var(--text)", bg = "var(--surface2)") => `<span class="pill" style="color:${fg};background:${bg}">${esc(txt)}</span>`;
const empty = (title, msg) => `<div class="card stack" style="gap:6px"><h3>${esc(title)}</h3><p class="muted small" style="margin:0">${esc(msg)}</p></div>`;
const tabs = (items, current, act) => `<div class="chips" role="tablist">${items.map(([k, label]) => `<button role="tab" aria-selected="${k === current}" class="${k === current ? "on" : ""}" data-act="${act}" data-k="${k}">${esc(label)}</button>`).join("")}</div>`;

function toast(msg, good = false) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.style.background = good ? "var(--lime)" : "var(--coral)";
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 4500);
}

async function run(fn) {
  try { return await fn(); } catch (e) {
    if (e.status === 401) { state.me = null; location.hash = "#/signin"; }
    toast(e.message || "Something went wrong");
    return undefined;
  }
}

const go = (hash) => (location.hash === hash ? route() : (location.hash = hash));

function ring(score, label, size = 128, color = "var(--ink)", track = "rgba(10,15,36,.14)") {
  const r = size * 0.375, c = 2 * Math.PI * r, w = size * 0.1;
  return `<div style="position:relative;width:${size}px;height:${size}px;color:${color}" role="img" aria-label="Form ${score}, ${esc(label)}">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${w}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${((c * score) / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center"><b style="font-family:var(--display);font-size:${size * 0.27}px;line-height:1">${score}</b><span class="tiny" style="font-size:${Math.max(9, size * 0.075)}px">${esc(label)}</span></div></div>`;
}


// ---------- routing ----------
const routes = { join: joinPage, signin, forgot, reset: resetPage, verify: verifyPage, handoff, dupr, home, events, entries: payEntry, payouts, clubs: clubPage, create, "new-club": newClub, chats, insights, profile, notifications, find, games: gamePage, "new-game": newGame };

async function route() {
  clearInterval(state.poll);
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  const name = parts[0] ?? "home";
  const params = new URLSearchParams(query ?? "");
  if (name === "handoff") return handoff(params);
  if (!state.me && store.get()) state.me = await api("GET", "/v1/me").catch(() => null);
  const open = ["signin", "forgot", "reset", "verify", "join", "find"]; // pages that work signed out
  if (!state.me && !open.includes(name)) {
    if (name === "games" && parts[1]) try { sessionStorage.setItem(NEXT_KEY, `#/games/${parts[1]}`); } catch { /* they'll land on Home instead */ }
    return go("#/signin");
  }
  if (state.me && !state.me.dupr.connected && !["dupr", "profile", ...open].includes(name)) return go("#/dupr");
  if (name === "dupr" && params.get("status") === "connected") state.me = await run(() => api("GET", "/v1/me"));
  document.getElementById("nav").hidden = !state.me?.dupr?.connected;
  const tab = name === "clubs" || name === "create" || name === "new-club" || name === "entries" || name === "find" || name === "games" || name === "new-game" ? "events" : name;
  for (const a of document.querySelectorAll("nav a")) a.classList.toggle("on", a.dataset.tab === tab);
  updateBadges();
  const fn = routes[name] ?? home;
  view.innerHTML = `<div class="spinner" role="status" aria-label="Loading"></div>`;
  await fn(parts.slice(1), params);
}
window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

function updateBadges() {
  const u = state.me?.unread;
  const set = (tab, n) => {
    const a = document.querySelector(`nav a[data-tab="${tab}"]`);
    if (!a) return;
    a.querySelector(".badge")?.remove();
    if (n > 0) a.insertAdjacentHTML("beforeend", `<span class="badge">${n > 99 ? "99+" : n}</span>`);
  };
  set("chats", u?.chats ?? 0);
  set("notifications", u?.notifications ?? 0);
}

async function refreshMe() {
  const m = await api("GET", "/v1/me").catch(() => null);
  if (m) { state.me = m; updateBadges(); }
}

// ---------- sign in ----------
async function signin() {
  view.innerHTML = `<div class="stack" style="max-width:440px;margin:32px auto;text-align:center">
    <img src="../logo.png" alt="" style="width:112px;height:112px;border-radius:28px;margin:0 auto">
    <h1 style="font-size:44px">PickleHeat</h1>
    <p class="muted">Heat Climb leagues, tournaments and your DUPR form, all in one place.</p>
    ${LIVE && cfg.GOOGLE_CLIENT_ID ? `<div id="google-signin" style="display:flex;justify-content:center;min-height:44px"></div>` : ""}
    ${LIVE && cfg.APPLE_SERVICES_ID ? `<div id="appleid-signin" data-color="white" data-border="false" data-type="sign in" style="height:52px;cursor:pointer"></div>` : ""}
    ${LIVE && (cfg.GOOGLE_CLIENT_ID || cfg.APPLE_SERVICES_ID) ? `<div class="muted small">or use email</div>` : ""}
    <form class="stack" id="email-form" style="text-align:left">
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" autocomplete="${signupMode ? "new-password" : "current-password"}" minlength="8" required></label>
      <label id="name-field" ${signupMode ? "" : "hidden"}>Your name<input name="name" autocomplete="name"></label>
      <button class="btn block" type="submit" id="email-go">${signupMode ? "Create account" : "Sign in"}</button>
      <button class="btn secondary block" type="button" data-act="toggle-signup">${signupMode ? "Have an account? Sign in" : "New here? Create an account"}</button>
      <a href="#/forgot" class="small" style="text-align:center">Forgot your password?</a>
    </form>
    <a class="btn secondary block" href="#/find">Browse open leagues</a>
    ${LIVE ? "" : `<div class="muted small">or</div><button class="btn secondary block" data-act="demo-signin">Try the demo account</button><p class="small muted">Demo mode: a sample club, Heat Climb league and tournaments. Accounts you create here stay in this browser, and nothing is charged.</p>`}
    <p class="small muted">By continuing you agree to the <a href="../privacy.html">Privacy Policy</a>.</p></div>`;
  if (LIVE) { loadAppleJs(); loadGoogleJs(); }
}

let signupMode = false;

// ---------- join links ----------
// Someone who opens a join link before they have an account is taken back to that event once they're in.
const NEXT_KEY = "pickleheat-next";
function afterSignIn() {
  let next = null;
  try { next = sessionStorage.getItem(NEXT_KEY); sessionStorage.removeItem(NEXT_KEY); } catch { /* storage unavailable: just go home */ }
  return next && /^#\/(events|games)\/[A-Za-z0-9_-]{1,64}$/.test(next) ? next : "#/home";
}

/** The event's own app page, on whichever site this is running on. */
const joinLink = (id) => `${location.origin}${location.pathname}#/join/${encodeURIComponent(id)}`;

async function joinPage(parts) {
  const id = parts[0];
  if (!id) return go("#/home");
  if (state.me?.dupr.connected) return go(`#/events/${encodeURIComponent(id)}`);
  const r = await api("GET", `/v1/public/events/${encodeURIComponent(id)}`).catch(() => null);
  if (!r) return (view.innerHTML = authCard(empty("This event isn't open", "The link may be old, or the organizer hasn't opened registration yet.") + `<a class="btn block" href="#/signin">Go to PickleHeat</a>`));
  const e = r.event, full = e.entryCount >= e.capacity, solo = individual(e.style) || e.format === "singles";
  try { sessionStorage.setItem(NEXT_KEY, `#/events/${e.id}`); } catch { /* they'll land on Home instead */ }
  view.innerHTML = authCard(`<div class="card stack" style="gap:8px">
      <div class="row wrap" style="gap:6px">${pill(STYLE[e.style].toUpperCase(), "var(--ink)", e.kind === "league" ? "var(--lime)" : "var(--coral)")}${pill(STATUS[e.status])}</div>
      <h1>${esc(e.name)}</h1>
      <span class="small muted">${esc(e.clubName ? `${e.clubName} · run by ${e.organizerName}` : `Run by ${e.organizerName}`)}</span>
      <div class="small stack" style="gap:2px">
        <span>📅 ${pretty(e.startDate)}${e.kind === "league" && e.weeks ? ` · ${e.weeks === 1 ? "1 round" : `${e.weeks} rounds, every ${e.roundDays} days`}` : e.endDate && e.endDate !== e.startDate ? ` – ${pretty(e.endDate)}` : ""}</span>
        ${e.venue || e.city ? `<span>📍 ${esc([e.venue, e.city].filter(Boolean).join(" · "))}${e.state ? ", " + esc(e.state) : ""}</span>` : ""}
        <span>📈 DUPR ${range(e)} · ${FORMAT[e.format]}</span>
        <span>👥 ${e.entryCount}/${e.capacity} ${solo ? "players" : "teams"}${full ? " · waitlist open" : ""}</span>
        <span>💳 ${isPaid(e) ? `${money(e.feeCents)} per player${e.memberFeeCents != null && e.memberFeeCents !== e.feeCents ? ` · members ${money(e.memberFeeCents)}` : ""}` : "Free"}</span>
      </div>
      ${e.description ? `<p class="small" style="margin:4px 0 0">${esc(e.description)}</p>` : ""}
      <span class="small muted">${BLURB[e.style]}</span></div>
    ${state.me
      ? `<a class="btn block" href="#/dupr">Connect DUPR to ${e.status === "open" ? "join" : "see this event"}</a>`
      : `<a class="btn block" href="#/signin">${e.status === "open" ? (full ? "Sign in to join the waitlist" : "Sign in to join") : "Sign in to see this event"}</a><p class="small muted" style="text-align:center;margin:0">New to PickleHeat? You can create an account on the next screen.</p>`}`);
}

// ---------- forgot password, reset, confirm email ----------
const authCard = (inner) => `<div class="stack" style="max-width:440px;margin:32px auto">${inner}</div>`;

function forgot() {
  view.innerHTML = authCard(`<h1>Forgot your password?</h1>
    <p class="muted">Enter the email you signed up with. We'll send a link to choose a new password.</p>
    <form class="stack" data-form="forgot"><label>Email<input name="email" type="email" autocomplete="email" required></label>
      <button class="btn block" type="submit">Email me a reset link</button></form>
    <a href="#/signin" class="small">Back to sign in</a>`);
}

function resetPage(_parts, params) {
  const t = params.get("t");
  if (!t) return go("#/forgot");
  view.innerHTML = authCard(`<h1>Choose a new password</h1>
    <form class="stack" data-form="reset"><input type="hidden" name="token" value="${esc(t)}">
      <label>New password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
      <span class="small muted">At least 8 characters. Anyone signed in with the old password is signed out.</span>
      <button class="btn block" type="submit">Save and sign in</button></form>`);
}

async function verifyPage(_parts, params) {
  const r = params.get("t") ? await api("POST", "/v1/auth/email/verify", { token: params.get("t") }).catch(() => null) : null;
  if (r && state.me) await refreshMe();
  view.innerHTML = authCard(r
    ? `<h1>Email confirmed ✓</h1><p class="muted">${esc(r.email)} is confirmed. You can reset your password by email if you ever forget it.</p><a class="btn block" href="${state.me ? "#/home" : "#/signin"}">${state.me ? "Continue" : "Sign in"}</a>`
    : `<h1>This link has expired</h1><p class="muted">Sign in and ask for a new confirmation email from your profile.</p><a class="btn block" href="${state.me ? "#/profile" : "#/signin"}">${state.me ? "Go to profile" : "Sign in"}</a>`);
}
function loadAppleJs() {
  if (!cfg.APPLE_SERVICES_ID) return;
  const s = document.createElement("script");
  s.src = "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";
  s.onload = () => window.AppleID.auth.init({ clientId: cfg.APPLE_SERVICES_ID, scope: "name email", redirectURI: location.origin + location.pathname, usePopup: true });
  document.head.appendChild(s);
}
function loadGoogleJs() {
  if (!cfg.GOOGLE_CLIENT_ID) return;
  const draw = () => {
    const el = document.getElementById("google-signin");
    if (!el || !window.google?.accounts?.id) return;
    window.google.accounts.id.initialize({
      client_id: cfg.GOOGLE_CLIENT_ID,
      callback: async (r) => signedIn(await run(() => api("POST", "/v1/auth/google", { credential: r.credential }))),
    });
    window.google.accounts.id.renderButton(el, { theme: "filled_blue", size: "large", shape: "pill", text: "continue_with", width: Math.min(400, el.offsetWidth || 320) });
  };
  if (window.google?.accounts?.id) return draw();
  const s = document.createElement("script");
  s.src = "https://accounts.google.com/gsi/client";
  s.async = true;
  s.onload = draw;
  document.head.appendChild(s);
}
document.addEventListener("AppleIDSignInOnSuccess", async (e) => {
  const d = e.detail;
  const name = [d.user?.name?.firstName, d.user?.name?.lastName].filter(Boolean).join(" ") || undefined;
  await signedIn(await run(() => api("POST", "/v1/auth/apple", { identityToken: d.authorization.id_token, name })));
});
document.addEventListener("AppleIDSignInOnFailure", (e) => { if (e.detail?.error !== "popup_closed_by_user") toast("Sign in failed. Please try again."); });

async function signedIn(me, to) {
  if (!me) return;
  store.set(me.token);
  state.me = me;
  state.form = null;
  go(to ? `#/${to}` : me.dupr.connected ? afterSignIn() : "#/dupr");
}

/** One-time link from the iPhone app: signs in here and opens the page it asked for (payments, payouts). */
async function handoff(params) {
  const t = params.get("t");
  if (!t) return go("#/home");
  view.innerHTML = `<div class="spinner" role="status" aria-label="Signing you in"></div>`;
  const r = await run(() => api("POST", "/v1/auth/handoff/redeem", { token: t }));
  if (!r) return (view.innerHTML = empty("This link has expired", "Open it again from the PickleHeat app, or sign in here."));
  await signedIn(r, r.to);
}

// ---------- DUPR ----------
async function dupr() {
  if (state.me.dupr.connected) return go(afterSignIn());
  view.innerHTML = `<div class="stack" style="max-width:520px;margin:24px auto">
    <div class="hero lime center"><div class="big" style="font-size:40px">Connect DUPR</div>
      <p>One time, about 30 seconds. PickleHeat then keeps your rating up to date and sends your league and tournament scores to DUPR once the organizer has reviewed them.</p></div>
    <div class="card stack small">
      <div class="row">${tile("↓", "var(--lime)")} Your DUPR ratings and recent matches come in</div>
      <div class="row">${tile("↑", "var(--coral)")} Confirmed scores go to DUPR after the organizer reviews them</div>
      <div class="row">${tile("🔒", "var(--sky)")} You log in on DUPR's own page. PickleHeat never sees your password</div>
    </div>
    <button class="btn block" data-act="connect-dupr">Connect my DUPR account</button>
    ${LIVE ? "" : `<p class="small muted center">Demo mode: this links a sample DUPR profile.</p>`}
    <button class="btn secondary block" data-act="signout">Sign out</button></div>`;
}

// ---------- data ----------
async function loadHome() {
  const [live, mine, disc, games] = await Promise.all([
    api("GET", "/v1/me/live").catch(() => ({ items: [], players: {} })),
    api("GET", "/v1/events").catch(() => ({ events: [] })),
    api("GET", "/v1/discover").catch(() => ({ events: [], clubs: [] })),
    api("GET", "/v1/games").catch(() => ({ games: [], players: {} })),
  ]);
  state.games = games;
  state.live = live;
  state.events = mine.events;
  state.discover = disc;
  if (!state.form) state.form = await api("GET", "/v1/me/form").catch(() => null);
  const u = state.me.user;
  if (u.lat != null && !state.recs) {
    const q = new URLSearchParams({ lat: u.lat, lng: u.lng, radius: Math.round(u.maxDistanceMiles) });
    state.recs = await api("GET", `/v1/tournaments/recommended?${q}`).catch(() => null);
  }
  await refreshMe();
}

// ---------- home ----------
const SCORED_KEY = "pickleheat-scored";
const hasScored = {
  get() { try { return localStorage.getItem(`${SCORED_KEY}-${state.me.user.id}`) === "1"; } catch { return false; } },
  set() { try { localStorage.setItem(`${SCORED_KEY}-${state.me.user.id}`, "1"); } catch { /* private mode */ } },
};

/** The same line all day, a different one tomorrow. */
const today = (lines) => lines[Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000) % lines.length];
const LINES = {
  confirm: ["One tap and it's official.", "Good games deserve a final score.", "Lock it in while you still remember that last rally."],
  enter: ["The game isn't over until the score is in.", "Win or learn, put it on the board.", "You did the hard part. This takes ten seconds.", "Bragging rights need receipts."],
  waiting: ["Your part's done. Go hydrate.", "Scores are in. Rest those knees."],
  playing: ["Paddle up. Your next game is coming.", "Warm up those dinks.", "Stay out of the kitchen. Mostly."],
  start: ["Every rating starts with one game.", "Get four people and a court. We'll do the rest.", "Your first score is one game away."],
};

const courtArt = `<svg class="court" viewBox="0 0 440 200" preserveAspectRatio="xMaxYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="3"><rect x="10" y="10" width="420" height="180"/><path d="M150 10V190M290 10V190M10 100H150M290 100H430"/><path d="M220 0V200" stroke-dasharray="7 6"/></g></svg>`;

/** The one thing to do next, biggest on the page. */
function spotlight(live) {
  const items = state.live.items, players = state.live.players, uid = state.me.user.id;
  const others = (m) => (side(m, uid) === "home" ? m.awayPlayers : m.homePlayers).map((id) => first(players, id)).join(" & ");
  const more = (n) => (n > 1 ? `<span class="small">${n - 1} more waiting below</span>` : "");
  const box = (tone, eyebrow, title, text, cta) => `<section class="hero spot ${tone}">${courtArt}<div class="stack"><span class="tiny">${esc(eyebrow)}</span><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row wrap">${cta}</div></div></section>`;

  const confirms = items.filter((it) => it.needsMyConfirmation);
  if (confirms.length) {
    const m = confirms[0].match;
    return box("coral", "Your call", `${others(m)} sent a score`, today(LINES.confirm), `<button class="btn ink" data-act="jump" data-id="${esc(m.id)}">Check the score</button>${more(confirms.length)}`);
  }
  const toEnter = items.filter((it) => it.match.status === "scheduled" && it.match.homePlayers.length && it.match.awayPlayers.length);
  if (toEnter.length) {
    const m = toEnter[0].match;
    return box("coral", toEnter[0].eventName, `Played ${others(m)} yet?`, today(LINES.enter), `<button class="btn ink" data-act="jump" data-form-open="1" data-id="${esc(m.id)}">Enter the score</button>${more(toEnter.length)}`);
  }
  if (items.some((it) => it.match.status === "reported")) {
    return box("sky", "All caught up", "Waiting on the other side", `${today(LINES.waiting)} They'll confirm your score next.`, `<a class="btn ink" href="#/events?tab=mine">See my events</a>`);
  }
  if (live.length) {
    const e = live[0].event, mine = e.organizerId === uid;
    return box("sky", STYLE[e.style] ?? "Next up", e.name, mine && e.status === "open" ? "Share the join link and fill those spots. Scores open once play starts." : today(LINES.playing), `<a class="btn ink" href="#/events/${esc(e.id)}">${mine ? "Manage event" : "Open event"}</a>`);
  }
  return box("coral", "Let's play", today(LINES.start), "Start a league for your group, or join one that's open. Then every score you enter shows up here.", `<a class="btn ink" href="#/create/league">Start a league</a><a class="btn ghost" href="#/events">Find one to join</a>`);
}

function ratingCard() {
  const me = state.me, d = me.dupr, f = me.form;
  const played = Math.min(3, state.form?.matches?.length ?? 0);
  const rated = d.doublesRating != null || d.singlesRating != null;
  return `<div class="hero lime row between rating">
    <div class="stack" style="gap:8px"><span class="tiny">DUPR ${d.doublesRating == null && d.singlesRating != null ? "Singles" : "Doubles"}</span>
      ${rated ? `<span class="big">${r2(d.doublesRating ?? d.singlesRating)}</span>${d.doublesReliability != null ? `<span class="pill">Reliability ${Math.round(d.doublesReliability)}%</span>` : ""}${d.doublesRating != null ? `<b class="small">Singles ${d.singlesRating == null ? "not rated yet" : r2(d.singlesRating)}</b>` : ""}`
        : `<span class="big nr">Not rated yet</span><span class="small">Your rating appears here once DUPR has rated your results.</span>`}
      <span class="small id">DUPR ID ${esc(d.duprId)}</span></div>
    <a href="#/insights" class="form-link" aria-label="Open insights">${f ? ring(f.score, f.label) : `<span class="dots" aria-hidden="true">${[0, 1, 2].map((i) => `<i class="${i < played ? "on" : ""}"></i>`).join("")}</span><b class="small">${played} of 3 matches<br>to your Form score</b>`}</a></div>`;
}

/** First steps, until they're all done. */
function firstSteps(live) {
  const scored = hasScored.get() || state.live.items.some((it) => it.match.reportedBy === state.me.user.id);
  const steps = [
    [true, "Connect DUPR", "Done. Your account is linked.", null],
    [live.length > 0 || state.events.length > 0 || scored, "Join or start an event", "Four players is all it takes.", "#/events"],
    [scored, "Enter your first score", "The other side confirms it with one tap.", state.live.items.length ? "jump" : null],
    [!!state.me.form, "Unlock your Form score", "It opens after 3 rated DUPR matches.", "#/insights"],
  ];
  const done = steps.filter((x) => x[0]).length;
  if (done === steps.length) return "";
  const next = steps.findIndex((x) => !x[0]);
  return `<section class="card stack steps"><div class="row between"><h2>First steps</h2><b class="small muted">${done} of ${steps.length} done</b></div>
    <div class="meter" role="img" aria-label="${done} of ${steps.length} steps done"><i style="width:${(done / steps.length) * 100}%;background:var(--lime)"></i></div>
    <ol>${steps.map(([ok, title, text, href], i) => {
      const inner = `<span class="step-dot ${ok ? "ok" : ""}" aria-hidden="true">${ok ? "✓" : i + 1}</span><span><b>${title}</b><span class="small muted">${text}</span></span>`;
      const cls = `row ${ok ? "done" : i === next ? "next" : ""}`;
      if (ok || !href) return `<li class="${cls}">${inner}</li>`;
      return href === "jump" ? `<li><button class="${cls}" data-act="jump" data-form-open="1" data-id="${esc(state.live.items[0].match.id)}">${inner}</button></li>` : `<li><a class="${cls}" href="${href}">${inner}</a></li>`;
    }).join("")}</ol></section>`;
}

const emptyCta = (title, msg, href, label) => `<div class="card stack" style="gap:10px"><h3>${esc(title)}</h3><p class="muted small" style="margin:0">${esc(msg)}</p><a class="btn secondary" style="align-self:flex-start" href="${href}">${esc(label)}</a></div>`;

async function home() {
  await loadHome();
  const me = state.me;
  const myClubs = state.discover.clubs.filter((c) => c.myRole);
  const live = state.events.filter((c) => c.event.status !== "completed");
  const open = state.discover.events.filter((c) => !c.myStatus).slice(0, 2);
  const myGames = state.games.games.filter((g) => g.playerIds.includes(me.user.id)).slice(0, 4);
  const games = Object.fromEntries(state.events.map((c) => [c.event.id, c.event.gamesPerMatch]));
  const quick = (href, icon, color, title, text) => `<a class="card row quick" href="${href}">${tile(icon, color)}<span><b>${title}</b><span class="small muted">${text}</span></span></a>`;
  view.innerHTML = `<div class="stack home">
    <div class="row between wrap"><div><div class="muted small">${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div><h1 style="font-size:32px">Hey, ${esc(me.user.name.split(" ")[0])}</h1></div>
      ${LIVE ? "" : pill("Demo", "var(--ink)", "var(--sky)")}</div>
    <div class="top-grid">${spotlight(live)}${ratingCard()}</div>
    ${state.live.items.length ? `<section class="stack"><h2>Your matches</h2><div class="grid">${state.live.items.slice(0, 6).map((it) => `<div class="stack" style="gap:6px">
      <div class="row between small"><a href="#/events/${esc(it.eventId)}" style="color:var(--coral)"><b>${esc(it.eventName)}${it.roundNumber ? ` · Round ${it.roundNumber}` : ""}${it.groupNumber ? ` · Heat ${it.groupNumber}` : ""}</b></a>${it.chatId ? `<a href="#/chats/${esc(it.chatId)}">💬 Chat</a>` : ""}</div>
      ${it.match.status === "scheduled" ? (it.play ? `<span class="small">📅 ${esc(sayWhen(it.play.at))}${it.play.place ? ` · ${esc(it.play.place)}` : ""}</span>` : it.chatId ? `<button class="link small" style="align-self:flex-start" data-act="open-heat" data-id="${esc(it.eventId)}">📅 Pick a time with your heat</button>` : "") : ""}
      ${matchCard(it.match, state.live.players, { gamesPerMatch: games[it.eventId] })}</div>`).join("")}</div></section>` : ""}
    ${myGames.length ? `<section class="stack"><h2>My open play</h2><div class="grid">${myGames.map((g) => gameRow(g, state.games.players)).join("")}</div></section>` : ""}
    ${firstSteps(live)}
    <div class="grid quicks">
      ${quick("#/create/league", "👥", "var(--lime)", "Create a league", "Weekly games, new partners")}
      ${quick("#/create/tournament", "🏆", "var(--coral)", "Create a tournament", "Brackets and pools")}
      ${quick("#/events?tab=play", "🏓", "var(--sky)", "Find a game", "Open play near you")}
      ${quick("#/events", "🔍", "var(--sky)", "Find events", "See what's open near you")}
      ${quick("#/insights", "📊", "var(--text)", "My insights", "Form, streaks and matches")}
    </div>
    <div class="grid">
      <section class="stack"><div class="row between"><h2>My leagues &amp; tournaments</h2><a href="#/events?tab=mine" class="small">See all</a></div>${live.length ? live.slice(0, 5).map(eventRow).join("") : emptyCta("No events yet", "Heat Climb is a good first league: sign up solo and play with new partners each game.", "#/create/league", "Start a Heat Climb")}</section>
      <section class="stack"><div class="row between"><h2>My clubs</h2><a href="#/events?tab=clubs" class="small">All clubs</a></div>${myClubs.length ? myClubs.map(clubRow).join("") : emptyCta("No clubs yet", "A club keeps your group's leagues, chat and member prices in one place.", "#/events?tab=clubs", "Browse clubs")}</section>
    </div>
    ${open.length || state.recs?.recommendations?.length ? `<section class="stack"><h2>Picked for you</h2><div class="grid">${open.map(eventRow).join("")}${(state.recs?.recommendations ?? []).slice(0, 2).map(recCard).join("")}</div></section>` : ""}
  </div>`;
}

const eventRow = (c) => {
  const e = c.event;
  const icon = individual(e.style) ? "🔥" : e.kind === "league" ? "👥" : "🏆";
  const tag = c.myStatus ? pill(ENTRY[c.myStatus], c.myStatus === "confirmed" ? "var(--lime)" : "var(--coral)") : e.status === "open" ? pill(c.myPriceCents > 0 ? money(c.myPriceCents) : "Free") : "";
  return `<a class="card row" href="#/events/${encodeURIComponent(e.id)}" style="color:var(--text)">${tile(icon, e.kind === "league" ? "var(--lime)" : "var(--coral)")}
  <span style="flex:1;min-width:0"><b>${esc(e.name)}</b><br><span class="small muted">${[STYLE[e.style], pretty(e.startDate), c.clubName].filter(Boolean).map(esc).join(" · ")}</span><br>
  <span class="row small" style="gap:6px;margin-top:4px">${tag}<span class="muted">${c.entryCount}/${e.capacity}${c.waitlistCount ? ` · ${c.waitlistCount} waitlist` : ""}${e.organizerId === state.me.user.id ? " · Organizer" : ""}</span></span></span><span class="muted">›</span></a>`;
};

const clubRow = (s) => `<a class="card row" href="#/clubs/${encodeURIComponent(s.club.id)}" style="color:var(--text)">${tile(esc(s.club.name[0]), "var(--sky)")}
  <span style="flex:1;min-width:0"><b>${esc(s.club.name)}</b> ${s.myRole && s.myRole !== "member" ? pill(s.myRole.toUpperCase(), "var(--ink)", "var(--lime)") : ""}<br><span class="small muted">${s.memberCount} members · ${s.leagueCount} leagues · ${s.tournamentCount} tournaments${s.distanceMiles != null ? ` · ${Math.round(s.distanceMiles)} mi` : ""}</span></span><span class="muted">›</span></a>`;

const recCard = (r) => `<div class="card stack" style="gap:8px">
  <div class="row between"><span class="tiny" style="color:var(--coral)">${esc(r.tournament.source === "sample" ? "Sample" : r.tournament.source)}</span><span class="small muted">${pretty(r.tournament.startDate)}</span></div>
  <h3>${esc(r.tournament.name)}</h3><span class="small muted">${esc(r.event.name)} · ${esc(r.tournament.city)}, ${esc(r.tournament.state)}</span>
  ${r.reasons.map((x) => `<span class="small" style="color:${x.includes("hot form") ? "var(--coral)" : "var(--text)"}">${x.includes("hot form") ? "🔥" : "✓"} ${esc(x)}</span>`).join("")}
  <div class="row between"><b>${r.event.feeCents != null ? money(r.event.feeCents) : ""}</b>${r.tournament.url ? `<a href="${esc(r.tournament.url)}" ${r.tournament.url.startsWith("http") ? `target="_blank" rel="noopener"` : ""}><b>View</b></a>` : `<b style="color:var(--lime)" class="small">${Math.round(r.score * 100)}% match</b>`}</div></div>`;

// ---------- matches ----------
function side(m, uid) { return m.homePlayers.includes(uid) ? "home" : m.awayPlayers.includes(uid) ? "away" : null; }
function scoreText(m) {
  if (m.lines?.length) return m.lines.filter((l) => l.games.length).map((l) => l.games.map((g) => `${g.us}–${g.them}`).join(" ")).join(" · ");
  return m.games.map((g) => `${g.us}–${g.them}`).join(", ");
}
function winner(m) {
  if (m.status !== "confirmed") return null;
  const tally = (games) => { let h = 0, a = 0; for (const g of games) { if (g.us > g.them) h++; else if (g.them > g.us) a++; } return [h, a]; };
  if (m.lines?.length) {
    let h = 0, a = 0;
    for (const l of m.lines) { const [x, y] = tally(l.games); if (x > y) h++; else if (y > x) a++; }
    return h === a ? null : h > a ? "home" : "away";
  }
  const [h, a] = tally(m.games);
  if (h !== a) return h > a ? "home" : "away";
  const ph = m.games.reduce((s, g) => s + g.us, 0), pa = m.games.reduce((s, g) => s + g.them, 0);
  return ph === pa ? null : ph > pa ? "home" : "away";
}

const matchIndex = new Map(); // id -> { match, players, opts } for score forms

/** opts: { home, away, tags, manager, gamesPerMatch } */
/** DUPR asks for a clear way to reach our support team about a match. */
const SUPPORT_EMAIL = "ramkumar.gudivada@gmail.com";
const disputeLink = (m) => `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Match problem on PickleHeat")}&body=${encodeURIComponent(`What's wrong with this match?\n\n\n\nScore: ${scoreText(m) || "none"}\nMatch: ${m.id}\nEvent: ${location.origin}${location.pathname}#/events/${m.eventId}`)}`;

function matchCard(m, players, opts) {
  matchIndex.set(m.id, { m, players, opts });
  const me = state.me.user.id, mine = side(m, me), rep = m.reportedBy ? side(m, m.reportedBy) : null;
  const ready = m.homePlayers.length && m.awayPlayers.length;
  const canConfirm = m.status === "reported" && ((mine && mine !== rep) || opts.manager);
  const canEnter = ready && (mine || opts.manager) && (m.status !== "confirmed" || (opts.manager && !m.bracket));
  const w = winner(m);
  const names = (ids) => (ids.length ? ids.map((id) => esc(first(players, id))).join(" &amp; ") : m.homeDead || m.awayDead ? "Bye" : "TBD");
  const team = (s) => {
    const label = s === "home" ? (opts.home ?? names(m.homePlayers)) : (opts.away ?? names(m.awayPlayers));
    const games = m.lines?.length ? [] : m.games;
    return `<div class="row between"><span style="font-weight:${w === s || mine === s ? 700 : 400}">${opts.home && s === "home" || opts.away && s === "away" ? esc(label) : label} ${w === s ? "✓" : ""}</span>
      <span class="row" style="gap:10px">${games.map((g) => { const v = s === "home" ? g.us : g.them, o = s === "home" ? g.them : g.us; return `<b class="score" style="color:${v > o ? "var(--text)" : "var(--muted)"}">${v}</b>`; }).join("")}</span></div>`;
  };
  const duprLabel = { ready: opts.manager ? "Ready for DUPR" : "Final · organizer reviews before DUPR", submitted: "Sent to DUPR ✓", failed: opts.manager ? "DUPR didn't accept it yet" : "Final · organizer reviews before DUPR", skipped: "Final · not sent to DUPR", not_rated: "Final" };
  const status = m.status === "scheduled" ? (ready ? "Not played" : "Waiting") : m.status === "reported" ? (canConfirm && mine ? "Confirm this score" : "Awaiting confirmation") : duprLabel[m.duprStatus] ?? "Final";
  const alert = opts.manager && m.duprStatus === "failed";
  const tagHtml = (opts.tags ?? []).map((t) => `<span class="tag ${t}">${t.toUpperCase()}</span>`).join("");
  const lines = m.lines?.some((l) => l.games.length) ? `<div class="stack small" style="gap:2px">${m.lines.map((l) => `<div class="row between"><span class="muted">${esc(l.label)}</span><b>${l.games.map((g) => `${g.us}–${g.them}`).join(" ")}</b></div>`).join("")}</div>` : "";
  return `<div class="card stack match" style="gap:8px" id="m-${esc(m.id)}">
    <div class="row between"><span class="row" style="gap:6px"><span class="tiny muted">${esc(m.label ?? "Match")}</span>${m.playedOn && m.status !== "scheduled" ? `<span class="small muted">${pretty(m.playedOn)}</span>` : ""}${tagHtml}</span><span class="small" style="color:${alert ? "var(--coral)" : "var(--muted)"}">${status}</span></div>
    ${team("home")}${team("away")}${lines}
    ${canConfirm || canEnter ? `<div class="row wrap">${canConfirm ? `<button class="btn" data-act="confirm-score" data-id="${esc(m.id)}">Confirm ${esc(scoreText(m))}</button>` : ""}${canEnter ? `<button class="btn secondary" data-act="score-form" data-id="${esc(m.id)}">${m.games.length || m.lines?.some((l) => l.games.length) ? "Edit score" : "Enter score"}</button>` : ""}</div>` : ""}
    ${opts.extra ?? ""}
    ${m.status !== "scheduled" && (mine || opts.manager) ? `<a class="small muted" style="align-self:flex-start;text-decoration:underline" href="${disputeLink(m)}">Report a problem with this match</a>` : ""}
    <div class="score-slot"></div></div>`;
}

function scoreForm(id) {
  const { m, players, opts } = matchIndex.get(id);
  const row = (name, g, i, need = true) => `<div class="row" style="gap:8px"><span class="small muted" style="width:70px">${esc(name)}</span><input class="score-in" type="number" min="0" max="30" inputmode="numeric" name="${i}-us" value="${g.us ?? ""}" placeholder="0" ${need ? "required" : ""} aria-label="${esc(name)}, first team"><span>–</span><input class="score-in" type="number" min="0" max="30" inputmode="numeric" name="${i}-them" value="${g.them ?? ""}" placeholder="0" ${need ? "required" : ""} aria-label="${esc(name)}, second team"></div>`;
  let body;
  if (m.lines?.length) {
    body = m.lines.map((l, i) => `<div class="stack" style="gap:4px"><b class="small">${esc(l.label)}</b><span class="small muted">${l.homePlayers.map((p) => esc(first(players, p))).join(" & ")} vs ${l.awayPlayers.map((p) => esc(first(players, p))).join(" & ")}</span>${row("Score", l.games[0] ?? {}, i)}</div>`).join("");
  } else {
    const n = Math.max(m.games.length, opts.gamesPerMatch ?? 1);
    const games = Array.from({ length: n }, (_, i) => m.games[i] ?? {});
    body = games.map((g, i) => row(`Game ${i + 1}`, g, i, i === 0)).join("") + (n > 1 ? `<span class="small muted">Leave a game blank if you didn't play it.</span>` : "");
  }
  const slot = document.querySelector(`#m-${CSS.escape(id)} .score-slot`);
  slot.innerHTML = `<form class="stack" data-form="score" data-id="${esc(id)}" style="gap:8px;border-top:1px solid var(--line);padding-top:10px">
    <h3>How did it go?</h3><span class="small muted">Left number = ${opts.home ? esc(opts.home) : m.homePlayers.map((p) => esc(first(players, p))).join(" & ")}. ${opts.manager ? "Organizer entries count right away." : "The other side confirms it."}${state.detail?.event?.submitToDupr ? " The organizer reviews results before they go to DUPR." : ""}</span>
    ${body}<label style="max-width:220px">Date played<input type="date" name="playedOn" required value="${esc(m.playedOn ?? localToday())}" max="${localToday()}"></label>
    <div class="row"><button class="btn" type="submit">Send score</button><button class="btn secondary" type="button" data-act="score-cancel" data-id="${esc(id)}">Cancel</button></div></form>`;
}

/** Did the signed-in player's side win? null when it's even (one game each). */
function playerWon(m) {
  const w = winner({ ...m, status: "confirmed" });
  return w == null ? null : w === side(m, state.me.user.id);
}

function cheer(m, firstOne) {
  if (firstOne) return "First score on the board! 🎉";
  const close = !m.lines?.length && m.games.some((g) => Math.abs(g.us - g.them) <= 2);
  const w = playerWon(m);
  if (w) return close ? "What a nailbiter. You got it! 🔥" : "Big win! 🔥";
  if (w === false) return close ? "So close. Run it back!" : "Score's in. Next one's yours.";
  return "Score's in. Good games!";
}

function celebrate() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = document.createElement("div");
  box.className = "confetti";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = Array.from({ length: 36 }, (_, i) => `<i style="left:${(i * 37) % 100}%;background:var(--${["lime", "coral", "sky", "text"][i % 4]});animation-delay:${(i % 9) * 60}ms;--spin:${(i % 2 ? 1 : -1) * (360 + i * 20)}deg;--drift:${((i * 53) % 120) - 60}px"></i>`).join("");
  document.body.append(box);
  setTimeout(() => box.remove(), 2800);
}

async function submitScore(form) {
  const id = form.dataset.id;
  const { m } = matchIndex.get(id);
  const fd = new FormData(form);
  const read = (i) => ({ us: Number(fd.get(`${i}-us`)), them: Number(fd.get(`${i}-them`)) });
  const body = m.lines?.length ? { lines: m.lines.map((_, i) => ({ games: [read(i)] })) } : { games: [...Array(form.querySelectorAll(".score-in").length / 2).keys()].map(read) };
  if (body.games) {
    const typed = body.games.map((_, i) => [fd.get(`${i}-us`), fd.get(`${i}-them`)].filter((v) => v !== "").length);
    if (typed.includes(1)) return toast("Fill in both sides of each game you played.");
    body.games = body.games.filter((_, i) => typed[i] === 2);
  }
  const all = body.lines ? body.lines.flatMap((l) => l.games) : body.games;
  if (all.some((g) => g.us === g.them)) return toast("A game can't end in a tie.");
  body.playedOn = fd.get("playedOn") || undefined;
  const r = await run(() => api("POST", `/v1/matches/${encodeURIComponent(id)}/score`, body));
  if (!r) return;
  if (r.match.lines && r.match.lines.length > (m.lines?.length ?? 0) && r.match.status === "scheduled") toast("It's 2–2. Play the DreamBreaker, then enter its score.", true);
  else if (!side(m, state.me.user.id)) toast("Score saved.", true);
  else {
    const firstOne = !hasScored.get();
    hasScored.set();
    toast(`${cheer(r.match, firstOne)}${r.match.status === "confirmed" ? "" : " The other side confirms it next."}`, true);
    if (firstOne || playerWon(r.match)) celebrate();
  }
  route();
}

// ---------- events list ----------
/** Official sites to browse and register on. Their terms don't allow copying listings without a written agreement, so we link. */
const FINDERS = [
  ["PickleballTournaments", "https://pickleballtournaments.com/search", "PPA Tour events and local tournaments, on a map", "PT", "var(--sky)"],
  ["FluidPB", "https://app.fluidpb.com/", "Local tournaments and leagues", "FL", "var(--coral)"],
];
const finders = () => `<section class="stack" style="grid-column:1/-1"><div><h2>Find more tournaments</h2><p class="small muted" style="margin:4px 0 0">Browse and register on the official site. It opens in a new tab.</p></div>
  <div class="grid">${FINDERS.map(([name, url, text, short, color]) => `<a class="card row quick" href="${url}" target="_blank" rel="noopener noreferrer">${tile(short, color)}<span style="flex:1;min-width:0"><b>${name}</b><span class="small muted">${text}</span></span><b class="small" style="color:var(--lime)">Browse ↗</b></a>`).join("")}</div></section>`;

async function events(parts, params) {
  if (parts[0]) return eventPage(parts[0], parts[1]);
  if (params.get("tab")) state.eventsTab = params.get("tab");
  await loadHome();
  const t = state.eventsTab;
  let body = "";
  if (t === "discover") {
    const open = state.discover.events.filter((c) => !c.myStatus);
    const recs = state.recs;
    body = (open.length ? `<h2 style="grid-column:1/-1">Open on PickleHeat</h2>${open.map(eventRow).join("")}` : "")
      + (recs?.recommendations?.length ? `<h2 style="grid-column:1/-1">Tournaments that fit your rating</h2>${recs.recommendations.map(recCard).join("")}<p class="small muted" style="grid-column:1/-1">Searched: ${recs.sources.filter((s) => s.ok).map((s) => esc(s.name)).join(", ")}.</p>`
        : state.me.user.lat == null ? `<div class="card stack"><h2>Where do you play?</h2><p class="muted">PickleHeat finds tournaments near you that fit your DUPR rating.</p><button class="btn" data-act="geo">Use my location</button></div>`
          : open.length ? "" : emptyCta("Nothing open on PickleHeat nearby", "Start a Heat Climb for your group, or look for a tournament below.", "#/create/league", "Start a Heat Climb"))
      + finders();
  } else if (t === "play") {
    body = `<div class="card row between wrap" style="grid-column:1/-1"><span><b>Short a player, or looking for one game?</b><br><span class="small muted">Post a time and a court. Others take the open spots.</span></span><a class="btn" href="#/new-game">Post a game</a></div>`
      + (state.games.games.length ? state.games.games.map((g) => gameRow(g, state.games.players)).join("") : empty("No open games right now", "Post the first one and share the link with your group."));
  } else if (t === "mine") {
    body = state.events.length ? state.events.map(eventRow).join("") : empty("No events yet", "Start a Heat Climb with your regular group, or run a tournament.");
  } else {
    const mine = state.discover.clubs.filter((c) => c.myRole), near = state.discover.clubs.filter((c) => !c.myRole);
    body = `<a class="btn secondary" href="#/new-club" style="grid-column:1/-1">Create a club</a>`
      + (mine.length ? `<h2 style="grid-column:1/-1">My clubs</h2>${mine.map(clubRow).join("")}` : "")
      + (near.length ? `<h2 style="grid-column:1/-1">Clubs near you</h2>${near.map(clubRow).join("")}` : "");
  }
  view.innerHTML = `<div class="stack"><div class="row between wrap"><h1>Events</h1><div class="row"><a class="btn secondary" href="#/create/league">New league</a><a class="btn" href="#/create/tournament">New tournament</a></div></div>
    ${tabs([["discover", "Discover"], ["play", "Open play"], ["mine", "My events"], ["clubs", "Clubs"]], t, "events-tab")}
    <div class="grid">${body}</div></div>`;
}

// ---------- event page ----------
async function eventPage(id, sub) {
  const d = await run(() => api("GET", `/v1/events/${encodeURIComponent(id)}`));
  if (!d) return (view.innerHTML = empty("Event not found", "It may have been removed, or it's private to its club."));
  state.detail = d;
  if (sub === "register") return registerPage(d);
  const e = d.event;
  const panes = individual(e.style)
    ? [["overview", "Overview"], ["heats", "Heats"], ["ranks", e.style === "flex_ladder" ? "Ladder" : "Standings"], ["stats", "Stats"], ["players", "Players"]]
    : [["overview", "Overview"], ["matches", "Matches"], ...(e.style === "single_elim" || e.style === "double_elim" ? [["bracket", "Bracket"]] : [["standings", "Standings"]]), ...(e.style === "pools_playoffs" ? [["bracket", "Playoffs"]] : []), ["players", "Teams"]];
  if (d.duprReview) { const n = d.duprReview.ready + d.duprReview.failed; panes.push(["dupr", n ? `DUPR review (${n})` : "DUPR review"]); }
  const pane = panes.some(([k]) => k === state.eventTab[id]) ? state.eventTab[id] : "overview";
  let body = "";
  if (pane === "overview") body = overview(d);
  else if (pane === "heats") body = await heatsPane(d);
  else if (pane === "ranks") body = await ranksPane(d);
  else if (pane === "stats") body = await statsPane(d);
  else if (pane === "matches") body = matchesPane(d);
  else if (pane === "standings") body = standingsPane(d);
  else if (pane === "bracket") body = bracketPane(d);
  else if (pane === "dupr") body = await reviewPane(d);
  else body = playersPane(d);
  view.innerHTML = `<div class="stack">
    <div class="card stack" style="gap:8px">
      <div class="row wrap" style="gap:6px">${pill(STYLE[e.style].toUpperCase(), "var(--ink)", e.kind === "league" ? "var(--lime)" : "var(--coral)")}${e.duprPlusOnly ? pill("DUPR+ MEMBERS", "var(--ink)", "var(--sky)") : ""}${e.duprClubName ? pill(`DUPR club: ${e.duprClubName}`) : ""}${pill(STATUS[e.status])}<span style="flex:1"></span>
        ${d.chatId ? `<a class="btn secondary" href="#/chats/${esc(d.chatId)}">💬 Event chat</a>` : ""}<button class="btn secondary" data-act="share" data-name="${esc(e.name)}">Share</button></div>
      <h1>${esc(e.name)}</h1>
      ${d.club ? `<a href="#/clubs/${esc(d.club.id)}" style="color:var(--sky)"><b>🏠 ${esc(d.club.name)}</b></a>` : ""}
      <div class="small stack" style="gap:2px">
        <span>📅 ${pretty(e.startDate)}${e.kind === "league" && e.weeks ? ` · ${e.weeks === 1 ? "1 round" : `${e.weeks} rounds, every ${e.roundDays} days`}` : e.endDate && e.endDate !== e.startDate ? ` – ${pretty(e.endDate)}` : ""}</span>
        ${e.venue || e.city ? `<span>📍 ${esc([e.venue, e.city].filter(Boolean).join(" · "))}${e.state ? ", " + esc(e.state) : ""}</span>` : ""}
        <span>📈 DUPR ${range(e)} · ${FORMAT[e.format]}</span>
        <span>👥 ${d.entries.length}/${e.capacity} ${teamSize(e) === 1 ? "players" : "teams"}${d.waitlist.length ? ` · ${d.waitlist.length} waitlist` : ""}</span>
        <span>💳 ${isPaid(e) ? `${money(e.feeCents)} per player${e.memberFeeCents != null && e.memberFeeCents !== e.feeCents ? ` · members ${money(e.memberFeeCents)}` : ""}` : "Free"}</span>
      </div>
    </div>
    ${tabs(panes, pane, "event-tab")}
    ${body}</div>`;
}

function overview(d) {
  const e = d.event, entry = d.myEntry;
  let mine = "";
  if (entry && entry.status !== "withdrawn") {
    mine = `<div class="card stack"><div class="row between"><h2>${entry.status === "waitlisted" ? "You're on the waitlist" : entry.status === "pending_payment" ? "Finish your registration" : "You're in"}</h2>${pill(ENTRY[entry.status], entry.status === "confirmed" ? "var(--lime)" : "var(--coral)")}</div>
      ${teamSize(e) > 1 ? `<span class="muted small">${esc(entry.teamName)}</span>` : ""}
      ${entry.status === "pending_payment" ? `<p class="small muted" style="margin:0">Entry fee ${money(d.myPriceCents)}. Your spot is confirmed once it's paid.</p><a class="btn" href="#/entries/${esc(entry.id)}/pay">How to pay</a>` : ""}
      ${["confirmed", "waitlisted", "pending_payment"].includes(entry.status) && e.status !== "completed" ? `<button class="btn secondary" data-act="withdraw" data-id="${esc(e.id)}">Withdraw</button>` : ""}</div>`;
  } else if (e.status === "open") {
    const full = d.entries.length >= e.capacity;
    mine = `<div class="card stack"><h2>${full ? "Full: join the waitlist" : "Registration is open"}</h2><span class="muted small">${d.myPriceCents > 0 ? `Your price: ${money(d.myPriceCents)}` : "Free to join"}</span><a class="btn" href="#/events/${esc(e.id)}/register">${full ? "Join waitlist" : "Register"}</a></div>`;
  }
  return `<div class="grid">${mine}
    ${e.description ? `<div class="card">${esc(e.description)}</div>` : ""}
    <div class="card stack" style="gap:6px"><h3>How it works</h3><span class="small muted">${BLURB[e.style]}</span>${e.submitToDupr ? `<span class="small" style="color:var(--lime)"><b>✓ Scores go to DUPR after the organizer reviews them</b></span>` : ""}</div>
    ${d.isManager ? organizerCard(d) : ""}
    ${e.status !== "draft" ? shareCard(d) : ""}</div>`;
}

/** A link and QR code that take anyone straight to this event, signed in or not. */
function shareCard(d) {
  const url = joinLink(d.event.id);
  return `<div class="card stack" style="align-items:center;text-align:center"><h3 style="align-self:flex-start">${d.isManager ? "Fill your " + (d.event.kind === "league" ? "league" : "tournament") : "Invite a friend"}</h3>
    <div style="border-radius:16px;overflow:hidden;line-height:0">${qrSvg(url, { size: 180, label: `QR code to join ${esc(d.event.name)}` })}</div>
    <span class="small muted">Scan to open this event, or send the link in a group text. People without an account sign up and land right here.</span>
    <input readonly value="${esc(url)}" aria-label="Join link" onclick="this.select()" style="font-size:13px">
    <div class="row wrap" style="justify-content:center"><button class="btn" data-act="share" data-name="${esc(d.event.name)}">Share link</button><button class="btn secondary" data-act="copy-join">Copy</button>${d.isManager ? `<button class="btn secondary" data-act="print-qr">Print QR sign</button>` : ""}</div></div>`;
}

function organizerCard(d) {
  const e = d.event;
  const running = d.rounds.find((r) => r.status === "in_progress"), next = d.rounds.find((r) => r.status === "upcoming");
  const btns = [];
  if (e.status === "draft") {
    if (isPaid(e) && !state.me.payouts.ready) btns.push(`<p class="small muted" style="margin:0">Choose how players pay you before you open a paid event.</p><a class="btn secondary" href="#/payouts">Payment settings</a>`);
    btns.push(`<button class="btn" data-act="ev" data-op="publish">Open registration</button>`);
  }
  if (individual(e.style)) {
    if (e.status !== "draft" && e.status !== "completed") {
      if (next) btns.push(`<button class="btn" data-act="ev" data-op="start-round">${running ? `Close round ${running.number} &amp; start ${next.number}` : `Start round ${next.number}`}</button>`);
      if (running && !next) btns.push(`<button class="btn" data-act="close-round" data-id="${esc(running.id)}">Close final round</button>`);
    }
  } else if (e.status === "open" || e.status === "closed") {
    btns.push(`<button class="btn" data-act="ev" data-op="schedule" ${d.entries.length < 2 ? "disabled" : ""}>${d.matches.length ? "Rebuild schedule" : "Build schedule"}</button>`);
  }
  if (e.status === "open") btns.push(`<button class="btn secondary" data-act="ev" data-op="close">Close registration</button>`);
  if (e.status !== "draft" && e.status !== "completed") btns.push(`<label class="check"><input type="checkbox" data-change="listed" ${e.listed ? "checked" : ""}> Show on the <a href="#/find">public page</a> while registration is open</label>`);
  if (e.status === "completed" || e.status === "in_progress") btns.push(`<details><summary class="small"><b>Start the next season</b></summary><form class="stack" data-form="next-season" style="margin-top:10px"><span class="small muted">Copies these settings into a draft. Everyone who played this season hears about it when you open registration.</span><label>First day<input type="date" name="startDate" required min="${localToday()}"></label><button class="btn secondary" type="submit">Create the draft</button></form></details>`);
  const waiting = d.duprReview ? d.duprReview.ready + d.duprReview.failed : 0;
  if (waiting) btns.unshift(`<button class="btn" data-act="event-tab" data-k="dupr">Review ${waiting} result${waiting === 1 ? "" : "s"} for DUPR</button>`);
  return `<div class="card stack"><h3>Organizer tools</h3>
    ${d.money && isPaid(e) ? `<div class="row between"><div><b class="num">${money(d.money.collectedCents)}</b><br><span class="small muted">collected</span></div><div><b class="num">${d.money.paidEntries}</b><br><span class="small muted">paid</span></div><div><b class="num">${d.money.pendingEntries}</b><br><span class="small muted">pending</span></div></div>` : ""}
    ${btns.join("")}
    <details><summary class="small"><b>Invite players (${d.invites.length})</b></summary>
      <form class="stack" data-form="invite" style="margin-top:10px"><label>One per line: name, email, DUPR ID<textarea name="csv" rows="5" placeholder="Sam Lee, sam@example.com, ABC123"></textarea></label><button class="btn secondary" type="submit">Invite</button></form>
      ${d.invites.map((i) => `<div class="row between small" style="padding:4px 0"><span>${esc(i.name)} <span class="muted">${esc([i.email, i.duprId].filter(Boolean).join(" · "))}</span></span><span class="muted">${esc(i.status)}</span></div>`).join("")}
    </details></div>`;
}

async function heatsPane(d) {
  if (!d.rounds.length) return empty("No rounds yet", "Rounds appear once registration opens.");
  const id = d.event.id;
  const sel = state.roundSel[id] ?? d.currentRoundId ?? [...d.rounds].reverse().find((r) => r.status !== "upcoming")?.id ?? d.rounds[0].id;
  const rv = await run(() => api("GET", `/v1/rounds/${encodeURIComponent(sel)}`));
  const picker = `<div class="chips">${d.rounds.map((r) => `<button class="${r.id === sel ? "on" : ""}" data-act="round-sel" data-k="${esc(r.id)}">R${r.number} <span class="tiny">${r.status === "in_progress" ? "LIVE" : r.status === "completed" ? "DONE" : pretty(r.startDate)}</span></button>`).join("")}</div>`;
  if (!rv) return picker;
  const me = state.me.user.id;
  const isPlayer = d.event.ladder.includes(me) || d.myEntry?.status === "confirmed";
  const myGroup = rv.groups.find((g) => g.group.id === rv.myGroupId);
  const heat = (g, mine) => `<div class="card stack" ${mine ? `style="border-color:var(--coral)"` : ""}>
    <div class="row between">${mine ? `<div><span class="tiny" style="color:var(--coral)">Your heat</span><h2>You're in Heat ${g.group.number}</h2></div>` : `<h3>Heat ${g.group.number}</h3>`}
      ${mine || d.isManager ? `<a href="#/chats/${esc(g.group.chatId)}" class="small">💬 Heat chat</a>` : ""}</div>
    <div class="row wrap" style="gap:6px">${g.group.playerIds.map((p) => `<span class="row small" style="gap:6px">${avatar(rv.players[p], 28)}${esc(first(rv.players, p))}</span>`).join("")}</div>
    ${mine ? heatTimes(g.group, rv) : g.group.play ? `<span class="small">📅 ${esc(sayWhen(g.group.play.at))} · ${esc(g.group.play.place)}</span>` : ""}
    ${mine || d.isManager ? g.matches.map((m) => matchCard(m, rv.players, { tags: rv.tags[m.id], manager: d.isManager, gamesPerMatch: d.event.gamesPerMatch })).join("") : ""}
    ${g.standings.length ? `<table><tbody>${g.standings.map((s, i) => `<tr><td style="width:24px;color:${i === 0 ? "var(--lime)" : "var(--muted)"}"><b>${i + 1}</b></td><td style="font-weight:${s.userId === me ? 700 : 400}">${esc(fullName(rv.players, s.userId))}</td><td>${s.wins}–${s.losses}</td><td class="muted">${s.pd >= 0 ? "+" : ""}${s.pd}</td></tr>`).join("")}</tbody></table>` : ""}
    ${mine && rv.round.status !== "completed" && !rv.subs.some((s) => s.userId === me && s.status === "open") ? `<button class="btn danger" data-act="sub-request" data-id="${esc(rv.round.id)}">I can't play: find a sub</button>` : ""}</div>`;
  const openSubs = rv.subs.filter((s) => s.status === "open");
  const others = rv.groups.filter((g) => g.group.id !== rv.myGroupId);
  return `${picker}
    <div class="row between"><h2>Round ${rv.round.number}</h2><span class="small muted">${pretty(rv.round.startDate)} – ${pretty(rv.round.endDate)}</span></div>
    ${rv.round.status === "upcoming" && isPlayer ? `<div class="card stack"><h3>${rv.myAttendance === "declined" ? "You're sitting this one out" : "Are you playing this round?"}</h3><span class="small muted">${d.event.style === "flex_ladder" ? "If you skip, you keep your ladder spot." : "Skipping is fine; you just won't score this round."}</span>
      <div class="row"><button class="btn ${rv.myAttendance === "declined" ? "secondary" : ""}" data-act="attend" data-id="${esc(rv.round.id)}" data-going="1">I'm in</button><button class="btn secondary" data-act="attend" data-id="${esc(rv.round.id)}" data-going="0">Can't make it</button></div></div>` : ""}
    ${rv.round.byes.includes(me) ? empty("You have a bye", "Odd numbers this round. You keep your spot.") : ""}
    ${myGroup ? heat(myGroup, true) : ""}
    ${openSubs.length ? `<h3>Subs needed</h3>${openSubs.map((s) => `<div class="card row between"><span class="row">${avatar(rv.players[s.userId])}<span><b>${esc(fullName(rv.players, s.userId))}</b> needs a sub<br><span class="small muted">Heat ${rv.groups.find((g) => g.group.id === s.groupId)?.group.number ?? ""}</span></span></span>
      ${s.userId === me ? `<button class="btn danger" data-act="sub-cancel" data-id="${esc(s.id)}">Cancel</button>` : rv.myGroupId !== s.groupId ? `<button class="btn" data-act="sub-accept" data-id="${esc(s.id)}">I'll sub</button>` : ""}</div>`).join("")}` : ""}
    ${others.length ? `<h3>${myGroup ? "Other heats" : "Heats"}</h3><div class="grid">${others.map((g) => heat(g, false)).join("")}</div>` : ""}
    ${!rv.groups.length && rv.round.status === "upcoming" ? empty("Heats aren't set yet", "The organizer starts the round, then everyone gets their heat and a heat chat.") : ""}
    ${d.isManager && rv.round.status === "in_progress" ? `<button class="btn secondary" data-act="close-round" data-id="${esc(rv.round.id)}">Close round ${rv.round.number}</button>` : ""}`;
}

async function ranksPane(d) {
  const r = await run(() => api("GET", `/v1/events/${encodeURIComponent(d.event.id)}/rankings`));
  if (!r) return "";
  if (!r.rows.length) return empty("No rankings yet", "Rankings appear after the first round closes.");
  const me = state.me.user.id;
  const mv = (row) => { const m = row.prevRank != null ? row.prevRank - row.rank : 0; return m > 0 ? `<span style="color:var(--lime)">▲${m}</span>` : m < 0 ? `<span style="color:var(--coral)">▼${-m}</span>` : `<span class="muted">–</span>`; };
  return `<span class="small muted">${r.round ? `After round ${r.round}` : "Starting order"}</span>
    <div class="card scroll" style="padding:6px 12px"><table><thead><tr><th>#</th><th></th><th>Player</th><th>W–L</th><th>PD</th>${d.event.style === "flex_ladder" ? "<th>Next</th>" : ""}</tr></thead><tbody>
    ${r.rows.map((row) => `<tr style="${row.userId === me ? "background:var(--surface2)" : ""}"><td><b>${row.rank}</b></td><td>${mv(row)}</td><td><span class="row" style="gap:8px">${avatar(r.players[row.userId], 28)}<span>${esc(fullName(r.players, row.userId))}<br><span class="small muted">${esc(ratingLine(r.players[row.userId]))}</span></span></span></td>
      <td>${row.played ? `${row.wins}–${row.losses}` : `<span class="muted">Sat out</span>`}</td><td>${row.pd >= 0 ? "+" : ""}${row.pd}</td>${d.event.style === "flex_ladder" ? `<td style="color:var(--sky)">${row.nextGroup ? `Heat ${row.nextGroup}` : ""}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}

async function statsPane(d) {
  const s = await run(() => api("GET", `/v1/events/${encodeURIComponent(d.event.id)}/stats`));
  if (!s) return "";
  if (!s.rows.length) return empty("No stats yet", "Stats build up as scores are confirmed.");
  const me = state.me.user.id;
  return `<div class="card scroll" style="padding:6px 12px"><table><thead><tr><th>Player</th><th>W–L</th><th>Win %</th><th>PF</th><th>PA</th><th>PD</th><th>DUPR ±</th></tr></thead><tbody>
    ${s.rows.map((r) => `<tr style="font-weight:${r.userId === me ? 700 : 400}"><td>${esc(fullName(s.players, r.userId))}</td><td>${r.wins}–${r.losses}</td><td>${Math.round(r.winPct * 100)}%</td><td>${r.pf}</td><td>${r.pa}</td><td>${r.pd >= 0 ? "+" : ""}${r.pd}</td>
      <td style="color:${(r.ratingChange ?? 0) > 0 ? "var(--lime)" : (r.ratingChange ?? 0) < 0 ? "var(--coral)" : "var(--muted)"}">${r.ratingChange == null ? "—" : (r.ratingChange > 0 ? "+" : "") + r.ratingChange.toFixed(2)}</td></tr>`).join("")}</tbody></table></div>`;
}

// ---------- a time for the heat ----------
const PARTS = [["early", "Early", "6–9 AM", "07:00"], ["morning", "Morning", "9–12", "09:30"], ["afternoon", "Afternoon", "12–5 PM", "14:00"], ["evening", "Evening", "5–10 PM", "18:00"]];
/** "Tue, Jan 5 at 6:30 PM". The time is on the clock where the league is played. */
const sayWhen = (at) => `${pretty(at)} at ${new Date(`${at}:00Z`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" })}`;
const sayTime = (slot) => { const [day, part] = slot.split(":"); return `${pretty(day)}, ${part}`; };

/** My heat: the time if it's set, otherwise a grid to tap and the times that suit most. */
function heatTimes(g, rv) {
  if (!rv.times) return g.play ? `<span class="small">📅 ${esc(sayWhen(g.play.at))} · ${esc(g.play.place)}</span>` : "";
  const t = rv.times, me = state.me.user.id, n = g.playerIds.length, mine = new Set(t.byPlayer[me] ?? []);
  state.heat = { group: g, mine, times: t, venue: state.detail.event.venue };
  const names = (ids) => ids.map((p) => esc(first(rv.players, p))).join(", ");
  const waiting = g.playerIds.filter((p) => !(t.byPlayer[p] ?? []).length);
  const grid = `<div class="scroll"><table class="times"><thead><tr><th></th>${PARTS.map(([, label, hours]) => `<th>${label}<br><span class="tiny muted">${hours}</span></th>`).join("")}</tr></thead><tbody>
    ${t.days.map((day) => `<tr><th scope="row">${pretty(day)}</th>${PARTS.map(([part, label]) => { const slot = `${day}:${part}`, who = g.playerIds.filter((p) => t.byPlayer[p]?.includes(slot)), on = mine.has(slot);
      return `<td><button class="slot ${on ? "on" : ""} ${who.length === n ? "all" : ""}" data-act="slot" data-k="${slot}" aria-pressed="${on}" aria-label="${pretty(day)} ${label}, ${who.length} of ${n} can play" title="${names(who)}">${who.length || ""}</button></td>`; }).join("")}</tr>`).join("")}</tbody></table></div>`;
  const picker = `<p class="small muted" style="margin:0">Tap every time you could play. The number is how many of you can.</p>${grid}
    ${t.best.length ? `<div class="stack" style="gap:6px"><b class="small">Best times</b>${t.best.map((b) => `<div class="row between"><span class="small"><b>${sayTime(b.slot)}</b><br><span class="muted">${b.playerIds.length === n ? "Everyone can play" : `${b.playerIds.length} of ${n}: ${names(b.playerIds)}`}</span></span><button class="btn secondary" data-act="play-form" data-k="${b.slot}">Use this</button></div>`).join("")}</div>` : ""}
    <span class="small muted">${waiting.length ? `Waiting for ${names(waiting)}.` : "Everyone has answered."}</span>`;
  const set = g.play ? `<div class="stack" style="gap:8px"><span class="tiny" style="color:var(--lime)">Game time</span><h3>📅 ${esc(sayWhen(g.play.at))}</h3>${g.play.place ? `<span>📍 <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(g.play.place)}" target="_blank" rel="noopener">${esc(g.play.place)}</a></span>` : ""}
      <div class="row wrap"><button class="btn secondary" data-act="calendar" data-at="${g.play.at}" data-place="${esc(g.play.place)}" data-title="${esc(state.detail.event.name)}">Add to calendar</button><button class="btn secondary" data-act="play-form">Change</button><button class="btn danger" data-act="play-clear">Clear</button></div></div>` : "";
  return `<div class="stack heat-times" style="gap:10px">${set}
    ${g.play ? `<details><summary class="small">Everyone's times</summary><div class="stack" style="gap:10px;margin-top:10px">${picker}</div></details>` : `<div class="row between"><h3>When can you play?</h3><button class="link small" data-act="play-form">Already agreed? Set the time</button></div>${picker}`}
    <div id="play-slot"></div></div>`;
}

/** A calendar file. Times have no zone on purpose: they're the clock on the wall at the court. */
function calendarFile(title, at, place) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, "").slice(0, 15), start = new Date(`${at}:00Z`), text = (s) => String(s).replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, " ");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PickleHeat//EN", "BEGIN:VEVENT", `UID:${at}-${Math.random().toString(36).slice(2)}@thepickleheat.com`, `DTSTAMP:${stamp(new Date())}Z`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 2 * 3_600_000))}`, `SUMMARY:${text(`Pickleball: ${title}`)}`, `LOCATION:${text(place)}`, "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", "DESCRIPTION:Pickleball soon", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}

// ---------- open play ----------
const spotsLeft = (g) => g.spots - g.playerIds.length;
const gameRow = (g, players) => `<a class="card row" href="#/games/${esc(g.id)}" style="color:var(--text)">${tile("🏓", "var(--sky)")}<span style="flex:1;min-width:0"><b>${esc(sayWhen(g.at))}</b><br><span class="small muted">${esc([g.place, g.city, g.state].filter(Boolean).join(" · "))}</span><br>
  <span class="row small" style="gap:6px;margin-top:4px">${g.playerIds.includes(state.me.user.id) ? pill(g.hostId === state.me.user.id ? "You're hosting" : "You're in", "var(--lime)") : pill(`${spotsLeft(g)} open`)}<span class="muted">${FORMAT[g.format]} · DUPR ${range(g)} · ${esc(first(players, g.hostId))}</span></span></span><span class="muted">›</span></a>`;

async function gamePage(parts) {
  if (!parts[0]) return go("#/events?tab=play");
  const r = await run(() => api("GET", `/v1/games/${encodeURIComponent(parts[0])}`));
  if (!r) return (view.innerHTML = empty("Game not found", "The link may be old."));
  const g = r.game, me = state.me.user.id, mine = g.playerIds.includes(me), left = spotsLeft(g), id = esc(g.id), on = g.status === "open";
  view.innerHTML = `<div class="stack" style="max-width:640px;margin:0 auto"><a href="#/events?tab=play" class="small">‹ Open play</a>
    <div class="card stack" style="gap:8px"><div class="row wrap" style="gap:6px">${pill("OPEN PLAY", "var(--ink)", "var(--sky)")}${pill(!on ? "Cancelled" : left > 0 ? `${left} spot${left === 1 ? "" : "s"} open` : "Full")}</div>
      <h1>${esc(sayWhen(g.at))}</h1><div class="small stack" style="gap:2px"><span>📍 <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([g.place, g.city, g.state].filter(Boolean).join(", "))}" target="_blank" rel="noopener">${esc([g.place, g.city, g.state].filter(Boolean).join(", "))}</a></span><span>📈 DUPR ${range(g)} · ${FORMAT[g.format]}</span></div>
      ${g.note ? `<p class="small" style="margin:0">${esc(g.note)}</p>` : ""}
      ${on ? `<div class="row wrap">${mine ? `<a class="btn" href="#/chats/${esc(g.chatId)}">💬 Game chat</a><button class="btn secondary" data-act="calendar" data-at="${g.at}" data-place="${esc(g.place)}" data-title="Open play">Add to calendar</button>` : left > 0 ? `<button class="btn" data-act="game-join" data-id="${id}">I'm in</button>` : ""}<button class="btn secondary" data-act="game-share" data-id="${id}">Share</button>${mine ? `<button class="btn danger" data-act="game-leave" data-id="${id}" data-host="${g.hostId === me ? 1 : ""}">${g.hostId === me ? "Cancel game" : "I can't make it"}</button>` : ""}</div>` : ""}</div>
    <h2>Players (${g.playerIds.length}/${g.spots})</h2>${g.playerIds.map((p) => `<div class="card row">${avatar(r.players[p])}<span><b>${esc(fullName(r.players, p))}</b>${p === g.hostId ? " · Host" : ""}<br><span class="small muted">${esc(ratingLine(r.players[p]))}</span></span></div>`).join("")}</div>`;
}

function newGame() {
  view.innerHTML = `<form class="stack" data-form="game" style="max-width:560px;margin:0 auto"><h1>Post a game</h1>
    <div class="form2"><label>Day<input type="date" name="date" required min="${localToday()}" value="${localToday()}"></label><label>Time<input type="time" name="time" required value="18:00"></label></div>
    <label>Courts<input name="place" required maxlength="120" placeholder="Park or club name"></label>
    <div class="form2"><label>City<input name="city" maxlength="80"></label><label>State<input name="state" required maxlength="40" placeholder="TX"></label></div>
    <div class="form2"><label>Format<select name="format"><option value="doubles">Doubles</option><option value="mixed">Mixed</option><option value="singles">Singles</option></select></label><label>Players, you included<input type="number" name="spots" min="2" max="16" value="4" required></label></div>
    <div class="form2"><label>Min DUPR (optional)<input type="number" step="0.05" min="1" max="8" name="minRating"></label><label>Max DUPR (optional)<input type="number" step="0.05" min="1" max="8" name="maxRating"></label></div>
    <label>Note (optional)<textarea name="note" rows="2" maxlength="500" placeholder="Bring your own balls, court 3…"></textarea></label>
    <p class="small muted" style="margin:0">Other players see the time, the courts and your name.</p>
    <button class="btn block" type="submit">Post it</button></form>`;
}

// ---------- browse without an account ----------
async function find(parts) {
  if (parts) state.found = null; // a fresh visit; filter changes reuse the list
  state.found ??= (await run(() => api("GET", "/v1/public/events")))?.events ?? null;
  const all = state.found ?? [], f = (state.findBy ??= { kind: "", state: "", level: "", q: "" });
  const fits = (e) => (!f.kind || e.kind === f.kind) && (!f.state || e.state.toUpperCase() === f.state) && (!f.level || ((e.minRating ?? 0) <= Number(f.level) + 0.49 && (e.maxRating ?? 9) >= Number(f.level))) && (!f.q || `${e.name} ${e.city} ${e.venue} ${e.clubName ?? ""}`.toLowerCase().includes(f.q.toLowerCase()));
  const list = all.filter(fits), states = [...new Set(all.map((e) => e.state.toUpperCase()).filter(Boolean))].sort();
  const pick = (name, label, options) => `<label>${label}<select data-change="find" name="${name}">${options.map(([v, t]) => `<option value="${esc(v)}" ${f[name] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  view.innerHTML = `<div class="stack"><div class="row between wrap"><h1>Open leagues &amp; tournaments</h1>${state.me ? "" : `<a class="btn secondary" href="#/signin">Sign in</a>`}</div>
    <div class="form2"><label>Search<input data-change="find" name="q" value="${esc(f.q)}" placeholder="Name, city or club"></label>${pick("kind", "Type", [["", "All"], ["league", "Leagues"], ["tournament", "Tournaments"]])}${pick("state", "State", [["", "Any"], ...states.map((s) => [s, s])])}${pick("level", "Your DUPR", [["", "Any"], ["2.5", "2.5–2.99"], ["3", "3.0–3.49"], ["3.5", "3.5–3.99"], ["4", "4.0–4.49"], ["4.5", "4.5+"]])}</div>
    <div class="grid">${list.map((e) => { const left = e.capacity - e.entryCount; return `<a class="card row" href="#/join/${esc(e.id)}" style="color:var(--text)">${tile(individual(e.style) ? "🔥" : e.kind === "league" ? "👥" : "🏆", e.kind === "league" ? "var(--lime)" : "var(--coral)")}<span style="flex:1;min-width:0"><b>${esc(e.name)}</b><br><span class="small muted">${esc([STYLE[e.style], pretty(e.startDate), [e.city, e.state].filter(Boolean).join(", ")].filter(Boolean).join(" · "))}</span><br><span class="small muted">DUPR ${range(e)} · ${left > 0 ? `${left} spot${left === 1 ? "" : "s"} left` : "Waitlist open"}</span></span><b>${isPaid(e) ? money(e.feeCents) : "Free"}</b></a>`; }).join("")}</div>
    ${list.length ? "" : empty(all.length ? "Nothing matches" : "Nothing listed yet", all.length ? "Try fewer filters." : "Run a league? Turn on “Show on the public page” in your event and it appears here.")}</div>`;
}

/** Organizer: confirmed results wait here. Nothing goes to DUPR until the organizer sends it. */
async function reviewPane(d) {
  const q = await run(() => api("GET", `/v1/events/${encodeURIComponent(d.event.id)}/dupr`));
  if (!q) return "";
  const c = q.counts, sendable = c.ready + c.failed;
  const where = (i) => (individual(d.event.style) ? `Round ${i.roundNumber}${i.groupNumber ? ` · Heat ${i.groupNumber}` : ""}` : i.match.label ?? `Round ${i.roundNumber}`);
  const item = (i) => {
    const m = i.match, id = esc(m.id);
    const missing = i.missingDupr.map((u) => fullName(q.players, u));
    const btns = [];
    // A corrected result: DUPR still has the earlier score until the correction is sent.
    const correcting = (i.status === "ready" || i.status === "failed") && !!m.duprMatchId;
    if (i.status === "ready" || i.status === "failed") btns.push(`<button class="btn" data-act="dupr-send" data-id="${id}">${i.status === "failed" ? "Try again" : correcting ? "Send correction" : "Send to DUPR"}</button>`, correcting ? `<button class="btn secondary" data-act="dupr-skip" data-id="${id}" data-sent="1">Take back from DUPR</button>` : `<button class="btn secondary" data-act="dupr-skip" data-id="${id}">Don't send</button>`);
    if (i.status === "skipped") btns.push(`<button class="btn secondary" data-act="dupr-send" data-id="${id}">Send to DUPR</button>`);
    if (i.status === "submitted") btns.push(`<button class="btn secondary" data-act="dupr-skip" data-id="${id}" data-sent="1">Take back from DUPR</button>`);
    btns.push(`<button class="btn danger" data-act="score-delete" data-id="${id}">Delete result</button>`);
    const notes = [
      correcting ? `<span class="small muted">DUPR still shows the earlier score until you send this correction.</span>` : "",
      i.status === "failed" && m.duprError ? `<span class="small" style="color:var(--coral)">${esc(m.duprError)}</span>` : "",
      missing.length && i.status !== "submitted" ? `<span class="small" style="color:var(--coral)">Not connected to DUPR yet: ${esc(missing.join(", "))}</span>` : "",
    ].join("");
    return matchCard({ ...m, label: where(i) }, q.players, {
      manager: true, gamesPerMatch: d.event.gamesPerMatch,
      home: m.homeEntryId ? teamName(d, m.homeEntryId) : undefined, away: m.awayEntryId ? teamName(d, m.awayEntryId) : undefined,
      extra: `${notes}<div class="row wrap">${btns.join("")}</div>`,
    });
  };
  const section = (title, status, hint, folded) => {
    const items = q.items.filter((i) => i.status === status);
    if (!items.length) return "";
    const body = `${hint ? `<p class="small muted" style="margin:0 0 10px">${hint}</p>` : ""}<div class="grid">${items.map(item).join("")}</div>`;
    return folded ? `<details><summary><b>${title} (${items.length})</b></summary><div style="margin-top:10px">${body}</div></details>` : `<h3>${title} (${items.length})</h3>${body}`;
  };
  return `<div class="stack">
    <div class="card stack" style="gap:8px"><h2>DUPR review</h2>
      <p class="small muted" style="margin:0">Players enter and confirm scores. Nothing is sent to DUPR until you send it here. Check each result, fix or delete anything that's wrong, then send.</p>
      <div class="row between"><div><b class="num">${c.ready}</b><br><span class="small muted">ready</span></div><div><b class="num">${c.failed}</b><br><span class="small muted">need attention</span></div><div><b class="num">${c.submitted}</b><br><span class="small muted">on DUPR</span></div></div>
      ${sendable ? `<button class="btn" data-act="dupr-send-all" data-n="${sendable}">Send all ${sendable} to DUPR</button>` : `<span class="small muted">Nothing is waiting right now.</span>`}</div>
    ${section("Needs attention", "failed", "You sent these, but DUPR hasn't accepted them. PickleHeat retries every hour.")}
    ${section("Ready to send", "ready")}
    ${section("Not sent", "skipped", "These count in PickleHeat but stay off DUPR.")}
    ${section("On DUPR", "submitted", "Already sent. Take one back if it turns out to be wrong.", true)}
    ${section("Not rated by DUPR", "not_rated", "Nothing in these results is a singles or doubles game DUPR rates.", true)}</div>`;
}

const teamName = (d, id) => (d.entries.find((e) => e.id === id) ?? d.waitlist.find((e) => e.id === id))?.teamName ?? "TBD";
const teamMatch = (d, m) => matchCard(m, d.players, { home: m.homeEntryId ? teamName(d, m.homeEntryId) : undefined, away: m.awayEntryId ? teamName(d, m.awayEntryId) : undefined, manager: d.isManager, gamesPerMatch: d.event.gamesPerMatch });

function matchesPane(d) {
  if (!d.matches.length) return empty("No matches yet", d.isManager ? "Build the schedule from Overview once teams are in." : "The organizer posts the schedule once registration closes.");
  const me = state.me.user.id;
  const mine = d.matches.filter((m) => side(m, me) && m.status !== "confirmed" && m.homePlayers.length && m.awayPlayers.length);
  const plain = d.matches.filter((m) => !m.bracket);
  const rounds = [...new Set(plain.map((m) => m.round))].sort((a, b) => a - b);
  const bracket = d.matches.filter((m) => m.bracket && !(m.homeDead && m.awayDead));
  return (mine.length ? `<h2>Your next matches</h2><div class="grid">${mine.map((m) => teamMatch(d, m)).join("")}</div>` : "")
    + rounds.map((r) => `<h3>${d.event.kind === "league" ? "Week" : "Round"} ${r}</h3><div class="grid">${plain.filter((m) => m.round === r).map((m) => teamMatch(d, m)).join("")}</div>`).join("")
    + (!rounds.length && bracket.length ? `<div class="grid">${bracket.map((m) => teamMatch(d, m)).join("")}</div>` : "");
}

function standingsPane(d) {
  if (!d.standings.some((p) => p.table.length)) return empty("No standings yet", "Standings fill in as scores are confirmed.");
  return `<div class="grid">${d.standings.map((p) => `<div class="card">${p.pool != null ? `<h3>Pool ${p.pool}</h3>` : ""}<table><thead><tr><th>Team</th><th>W–L</th><th>PD</th></tr></thead><tbody>
    ${p.table.map((s, i) => `<tr style="font-weight:${d.myEntry?.id === s.entrant ? 700 : 400}"><td>${i + 1}. ${esc(teamName(d, s.entrant))}</td><td>${s.wins}–${s.losses}</td><td>${s.diff >= 0 ? "+" : ""}${s.diff}</td></tr>`).join("")}</tbody></table></div>`).join("")}</div>`;
}

function bracketPane(d) {
  const b = d.matches.filter((m) => m.bracket);
  if (!b.length) return empty("No bracket yet", d.event.style === "pools_playoffs" ? "Playoffs are drawn when pool play finishes." : "The bracket is drawn when the organizer builds the schedule.");
  return ["W", "L", "GF"].map((s) => {
    const ms = b.filter((m) => m.bracket.side === s && !(m.homeDead && m.awayDead));
    if (!ms.length) return "";
    const rounds = [...new Set(ms.map((m) => m.bracket.round))].sort((a, b) => a - b);
    return `<h3>${s === "W" ? (d.event.style === "double_elim" ? "Winners bracket" : "Bracket") : s === "L" ? "Losers bracket" : "Grand final"}</h3>
      <div class="bracket">${rounds.map((r) => `<div class="col">${ms.filter((m) => m.bracket.round === r).sort((a, b) => a.bracket.slot - b.bracket.slot).map((m) => teamMatch(d, m)).join("")}</div>`).join("")}</div>`;
  }).join("");
}

function playersPane(d) {
  const e = d.event;
  const row = (en) => `<div class="card row between"><span class="row" style="gap:10px"><span class="row" style="gap:0">${en.playerIds.map((p) => avatar(d.players[p], 32)).join("")}</span>
    <span><b>${esc(teamSize(e) === 1 ? fullName(d.players, en.playerIds[0]) : en.teamName)}</b><br><span class="small muted">${en.playerIds.map((p) => esc(ratingLine(d.players[p]))).join(" · ")}</span></span></span>
    <span class="row">${en.status !== "confirmed" ? `<span class="small" style="color:var(--coral)">${ENTRY[en.status]}</span>` : ""}${en.comped ? `<span class="small muted">comped</span>` : ""}
    ${d.isManager && en.status === "pending_payment" ? `<button class="btn secondary" data-act="mark-paid" data-id="${esc(en.id)}">Mark paid</button>` : ""}
    ${d.isManager && en.status === "confirmed" && isPaid(e) && !en.comped ? `<button class="btn danger" data-act="refund" data-id="${esc(en.id)}">Refund</button>` : ""}</span></div>`;
  return `<h2>${d.entries.length} ${teamSize(e) === 1 ? "players" : "teams"}</h2><div class="grid">${d.entries.map(row).join("")}</div>
    ${d.waitlist.length ? `<h2>Waitlist</h2><div class="grid">${d.waitlist.map(row).join("")}</div>` : ""}`;
}

// ---------- register & pay (the website is where entry fees are paid) ----------
function registerPage(d) {
  const e = d.event, size = teamSize(e);
  const myR = e.format === "singles" ? state.me.dupr.singlesRating ?? state.me.dupr.doublesRating : state.me.dupr.doublesRating;
  const fits = (e.minRating == null && e.maxRating == null) || (myR != null && (e.minRating == null || myR >= e.minRating) && (e.maxRating == null || myR <= e.maxRating));
  if (d.myEntry && d.myEntry.status !== "withdrawn") return go(`#/events/${e.id}`);
  view.innerHTML = `<div class="stack" style="max-width:560px;margin:0 auto">
    <a href="#/events/${esc(e.id)}" class="small">‹ Back to event</a>
    <div class="hero ${e.kind === "league" ? "lime" : "coral"} stack" style="gap:8px"><span class="tiny">${STYLE[e.style]} · ${FORMAT[e.format]}</span><h1 style="font-size:32px">${esc(e.name)}</h1><span>${pretty(e.startDate)} · DUPR ${range(e)}</span></div>
    <div class="card row">${fits ? "✅" : "⚠️"} Your DUPR ${r2(myR)} ${fits ? "fits" : "is outside this event's range"}</div>
    <form class="stack" data-form="register">
      ${size === 1 ? (individual(e.style) ? `<p class="card small muted">Sign up on your own. PickleHeat puts you in a heat each round and rotates your partners.</p>` : "")
        : `<div class="card stack"><b class="small muted">${size === 2 ? "Partner's DUPR ID" : "Teammates' DUPR IDs"}</b>${Array.from({ length: size - 1 }, (_, i) => `<input name="p${i}" required placeholder="${LIVE ? "DUPR ID" : `Try ${["DEMO-PR04", "DEMO-BR03", "DEMO-CH01"][i] ?? "a DUPR ID"}`}" autocapitalize="characters">`).join("")}
          <span class="small muted">Partners need PickleHeat with DUPR connected.</span><input name="teamName" placeholder="Team name (optional)"></div>`}
      ${d.myPriceCents > 0 ? `<div class="card row between"><span class="muted">Entry fee</span><b class="num">${money(d.myPriceCents)}</b></div><p class="small muted">${d.payment?.card && d.payment.direct ? "Pay by card, or pay the organizer directly. You choose next." : d.payment?.direct ? "You pay the organizer directly. We'll show you how next." : "Paid securely by card through Stripe, to the organizer's own account."} ${esc(refundLine(d.payment) || "Refunds follow the organizer's policy.")}</p>` : ""}
      <button class="btn block" type="submit" ${fits ? "" : "disabled"}>${d.entries.length >= e.capacity ? "Join waitlist" : d.myPriceCents > 0 && d.payment?.card && !d.payment.direct ? `Register &amp; pay ${money(d.myPriceCents)}` : "Register"}</button>
    </form></div>`;
}

async function submitRegister(form) {
  const d = state.detail, fd = new FormData(form);
  const partnerDuprIds = [...fd.keys()].filter((k) => /^p\d$/.test(k)).map((k) => String(fd.get(k)).trim().toUpperCase());
  const r = await run(() => api("POST", `/v1/events/${encodeURIComponent(d.event.id)}/register?client=web`, { partnerDuprIds, teamName: fd.get("teamName") || undefined }));
  if (!r) return;
  if (r.payOnWeb && r.entry.status === "pending_payment") return r.checkoutUrl ? pay(r.entry.id, r.checkoutUrl) : go(`#/entries/${r.entry.id}/pay`);
  toast(r.entry.status === "waitlisted" ? "You're on the waitlist. We'll tell you if a spot opens." : "You're in!", true);
  go(`#/events/${d.event.id}`);
}

async function pay(entryId, checkoutUrl) {
  if (!LIVE) {
    const r = await run(() => api("POST", `/v1/demo/pay/${encodeURIComponent(entryId)}`));
    if (r) { toast("Demo payment complete. Nothing was charged.", true); go(`#/events/${r.entry.eventId}`); }
    return;
  }
  const url = checkoutUrl ?? (await run(() => api("POST", `/v1/entries/${encodeURIComponent(entryId)}/checkout`)))?.url;
  if (url) location.href = url;
}

/** #/entries/<id>/pay — the link the iPhone app and notifications open. Shows the ways this organizer takes payment. */
async function payEntry(parts, params) {
  const id = parts[0];
  const p = await run(() => api("GET", `/v1/entries/${encodeURIComponent(id)}/payment`));
  if (!p) return (view.innerHTML = empty("Entry not found", "It may have been withdrawn."));
  if (p.entry.status !== "pending_payment") { if (params?.get("paid") === "1") toast("Payment received. You're in!", true); return go(`#/events/${p.eventId}`); }
  if (params?.get("paid") === "1") toast("Stripe is still confirming your payment. Check back in a minute.", true);
  const policy = refundLine(p);
  view.innerHTML = `<div class="stack" style="max-width:520px;margin:0 auto"><a class="small" href="#/events/${esc(p.eventId)}">‹ Back to event</a>
    <div class="card stack"><h1 style="font-size:28px">${esc(p.eventName)}</h1><div class="row between"><span class="muted">Entry fee</span><b class="num" style="font-size:24px">${money(p.amountCents)}</b></div></div>
    ${p.card ? `<div class="card stack"><h3>Pay by card</h3><span class="small muted">Secure checkout by Stripe. Your spot is confirmed right away.</span><button class="btn" data-act="pay" data-id="${esc(id)}">Pay ${money(p.amountCents)}</button></div>` : ""}
    ${p.direct ? `<div class="card stack"><h3>Pay ${esc(p.organizerName)} directly</h3><p style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere">${esc(p.direct)}</p><span class="small muted">Your spot is held. ${esc(p.organizerName)} confirms it when the money arrives.</span></div>` : ""}
    ${!p.card && !p.direct ? `<div class="card">The organizer isn't taking payments right now. Message them in the event chat.</div>` : ""}
    ${policy ? `<div class="card stack" style="gap:4px"><h3>Refunds</h3><span class="small muted">${esc(policy)}</span></div>` : ""}</div>`;
}

// ---------- payment settings (organizers) ----------
const cardFee = (cents) => Math.round(cents * 0.029) + 30; // Stripe's standard US card price
const REFUNDS = ["Full refund up to two weeks before the first day.", "Full refund up to two days before the first day.", "No refunds after registration closes, except for injury."];
const refundLine = (p) => [p?.refundPolicy, p?.keepCardFee && p?.card ? "Card refunds are minus Stripe's card fee." : ""].filter(Boolean).join(" ");

async function payouts(_parts, params) {
  const s = await run(() => api("GET", "/v1/payouts/status"));
  if (!s) return;
  if (params.get("status") === "done") toast(s.ready ? "Stripe is connected." : "Almost there: Stripe is still checking your details.", s.ready);
  await refreshMe();
  state.payFee = s.fee;
  const v = s.settings;
  const stripe = !s.available ? `<p class="small muted" style="margin:0">Card payments aren't available on PickleHeat yet. Players can pay you directly for now.</p>`
    : s.ready ? `<div class="row between wrap"><b style="color:var(--lime)">✓ Stripe connected</b>${LIVE ? `<button class="btn secondary" type="button" data-act="payout-dashboard">Open Stripe</button>` : ""}</div>`
      : `<button class="btn" type="button" data-act="payout-onboard">${s.linked ? "Finish connecting Stripe" : "Connect Stripe"}</button>
        <p class="small muted" style="margin:0">${LIVE ? "You'll need your bank details and ID. It takes about ten minutes, and you come back here after." : "Demo mode: this completes instantly and nothing is charged."}</p>`;
  view.innerHTML = `<div class="stack" style="max-width:600px;margin:0 auto"><h1>Payment settings</h1>
    <p class="muted" style="margin:0">How players pay you for your leagues and tournaments. Free events don't need any of this.</p>
    <form class="stack" data-form="pay-settings">
      <div class="card stack"><label class="check"><input type="checkbox" name="card" ${v.card ? "checked" : ""}> <b>Card payments online</b></label>
        <p class="small muted" style="margin:0">Players pay when they register. The money goes to your own Stripe account, and Stripe takes its card fee (2.9% + 30¢) from it. Refunds and disputes are yours to handle.</p>
        ${stripe}</div>
      <div class="card stack"><label class="check"><input type="checkbox" name="direct" ${v.direct ? "checked" : ""}> <b>Players pay me directly</b></label>
        <p class="small muted" style="margin:0">Venmo, Zelle or cash. There's no fee from PickleHeat. Their spot is held, and you tap Mark paid when the money arrives.</p>
        <label>How to pay you<textarea name="directNote" rows="2" maxlength="300" placeholder="Venmo @your-name, or cash at the first match">${esc(v.directNote)}</textarea></label></div>
      <div class="card stack"><h3>Refund policy</h3>
        <label>Players see this before they pay<textarea name="refundPolicy" id="refund-policy" rows="3" maxlength="500" placeholder="For example: full refund up to two weeks before the first day">${esc(v.refundPolicy)}</textarea></label>
        <div class="row wrap" style="gap:6px">${REFUNDS.map((r, i) => `<button class="btn secondary" type="button" style="font-size:13px;padding:8px 12px" data-act="refund-preset" data-i="${i}">${["Two weeks", "Two days", "Injury only"][i]}</button>`).join("")}</div>
        <label class="check"><input type="checkbox" name="keepCardFee" ${v.keepCardFee ? "checked" : ""}> Keep Stripe's card fee when I refund a card payment</label></div>
      <button class="btn block" type="submit">Save</button></form>
    <div class="card stack"><h3>What you'll receive</h3>
      <label style="max-width:200px">Entry fee ($)<input type="number" min="1" step="1" value="25" data-change="fee-calc"></label>
      <div id="fee-calc">${feeTable(2500, s.fee)}</div></div>
    <a class="btn secondary" href="#/events?tab=mine">Back to my events</a></div>`;
}

function feeTable(cents, fee) {
  if (!(cents >= 100)) return `<p class="small muted" style="margin:0">Enter a fee of $1 or more.</p>`;
  const ours = Math.min(cents - 1, Math.round((cents * fee.percent) / 100) + fee.cents), stripe = cardFee(cents);
  const line = (a, b, strong) => `<div class="row between"${strong ? "" : ` style="color:var(--muted)"`}><span>${a}</span><b class="num">${b}</b></div>`;
  return `<div class="stack" style="gap:6px">${line("Player pays by card", money(cents))}${line("Stripe's card fee", "−" + money(stripe))}${line("PickleHeat fee", ours ? "−" + money(ours) : "None")}${line("You receive", money(Math.max(0, cents - ours - stripe)), true)}
    <span class="small muted">Paid to you directly, you receive all ${money(cents)}. Some cards, such as cards from other countries, cost more.</span></div>`;
}

async function savePaySettings(form) {
  const fd = new FormData(form), on = (k) => fd.get(k) === "on";
  const s = await run(() => api("PUT", "/v1/payouts/settings", { card: on("card"), direct: on("direct"), directNote: fd.get("directNote"), refundPolicy: fd.get("refundPolicy"), keepCardFee: on("keepCardFee") }));
  if (!s) return;
  await refreshMe();
  toast(state.me.payouts.ready ? "Saved. You can open paid events." : on("card") ? "Saved. Connect Stripe to start taking cards." : "Saved. Turn on a way to pay before opening a paid event.", state.me.payouts.ready);
  route();
}

// ---------- clubs ----------
async function clubPage(parts) {
  const id = parts[0];
  const d = await run(() => api("GET", `/v1/clubs/${encodeURIComponent(id)}`));
  if (!d) return (view.innerHTML = empty("Club not found", ""));
  const s = d.summary, manager = s.myRole === "owner" || s.myRole === "admin";
  view.innerHTML = `<div class="stack">
    <div class="card stack"><div class="row">${tile(esc(s.club.name[0]), "var(--sky)")}<div><h1>${esc(s.club.name)}</h1><span class="muted small">${esc([s.club.city, s.club.state].filter(Boolean).join(", "))}</span></div></div>
      ${s.club.description ? `<p style="margin:0">${esc(s.club.description)}</p>` : ""}
      <div class="row wrap" style="gap:6px">${pill(`${s.memberCount} members`)}${pill(`${s.leagueCount} leagues`)}${pill(`${s.tournamentCount} tournaments`)}</div>
      ${s.myRole ? `<div class="row between"><b style="color:var(--lime)">✓ You're ${s.myRole === "member" ? "a member" : `an ${s.myRole}`}</b><span class="row">${d.chatId ? `<a class="btn secondary" href="#/chats/${esc(d.chatId)}">💬 Club chat</a>` : ""}${s.myRole !== "owner" ? `<button class="btn danger" data-act="club-leave" data-id="${esc(id)}">Leave</button>` : ""}</span></div>`
        : `<button class="btn" data-act="club-join" data-id="${esc(id)}">Join club</button><span class="small muted">Members see club events first and get member prices.</span>`}
    </div>
    ${manager ? `<div class="row"><a class="btn secondary" href="#/create/league?club=${esc(id)}">New league</a><a class="btn" href="#/create/tournament?club=${esc(id)}">New tournament</a></div>` : ""}
    <h2>Events</h2><div class="grid">${d.events.length ? d.events.map(eventRow).join("") : empty("No events yet", manager ? "Create the club's first league or tournament." : "Check back soon.")}</div>
    <h2>Members</h2><div class="card" style="padding:6px 12px"><table><tbody>${d.members.map((m) => `<tr><td><span class="row" style="gap:8px">${avatar(d.players[m.userId], 28)}<span>${esc(fullName(d.players, m.userId))}<br><span class="small muted">${esc(ratingLine(d.players[m.userId]))}</span></span></span></td>
      <td>${m.role !== "member" ? pill(m.role.toUpperCase(), "var(--ink)", "var(--lime)") : ""}</td>
      <td style="text-align:right">${s.myRole === "owner" && m.role !== "owner" ? `<button class="btn secondary" data-act="club-role" data-id="${esc(id)}" data-user="${esc(m.userId)}" data-role="${m.role === "admin" ? "member" : "admin"}">${m.role === "admin" ? "Make member" : "Make admin"}</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}

function newClub() {
  view.innerHTML = `<form class="stack" data-form="club" style="max-width:560px;margin:0 auto"><h1>New club</h1>
    <label>Club name<input name="name" required minlength="2" maxlength="80"></label>
    <label>What's your club about?<textarea name="description" rows="3"></textarea></label>
    <div class="form2"><label>City<input name="city"></label><label>State<input name="state"></label></div>
    <p class="small muted">You'll be the owner. Make others admins so they can run events too.</p>
    <button class="btn block" type="submit">Create club</button></form>`;
}

// ---------- create event ----------
const STYLE_OPTIONS = { league: ["flex_ladder", "scramble", "round_robin"], tournament: ["double_elim", "single_elim", "pools_playoffs", "round_robin", "scramble"] };

async function create(parts, params) {
  const kind = parts[0] === "league" ? "league" : "tournament";
  if (!state.discover) await loadHome();
  const clubs = state.discover.clubs.filter((c) => c.myRole === "owner" || c.myRole === "admin");
  const club = params.get("club");
  const d = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  view.innerHTML = `<form class="stack" data-form="create" style="max-width:720px;margin:0 auto">
    <h1>${kind === "league" ? "New league" : "New tournament"}</h1>
    <input type="hidden" name="kind" value="${kind}">
    <label>Name<input name="name" required maxlength="80"></label>
    <label>Description (optional)<textarea name="description" rows="2"></textarea></label>
    ${clubs.length ? `<label>Club<select name="clubId"><option value="">No club</option>${clubs.map((c) => `<option value="${esc(c.club.id)}" ${c.club.id === club ? "selected" : ""}>${esc(c.club.name)}</option>`).join("")}</select></label>` : ""}
    <div class="form2">
      <label>Style<select name="style" data-change="style">${STYLE_OPTIONS[kind].map((s) => `<option value="${s}">${STYLE[s]}</option>`).join("")}</select></label>
      <label>Format<select name="format">${Object.entries(FORMAT).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
    </div>
    <p class="small muted" id="style-blurb">${BLURB[STYLE_OPTIONS[kind][0]]}</p>
    <div class="form2">
      <label>${kind === "league" ? "First round" : "Date"}<input type="date" name="startDate" value="${d}" min="${new Date().toISOString().slice(0, 10)}" required></label>
      ${kind === "league" ? `<label>Rounds<input type="number" name="weeks" value="8" min="1" max="26"></label><label>Every (days)<input type="number" name="roundDays" value="7" min="1" max="31"></label>` : ""}
      <label>Games per match<input type="number" name="gamesPerMatch" value="${kind === "league" ? 2 : 1}" min="1" max="5"></label>
      <label>Capacity (players or teams)<input type="number" name="capacity" value="16" min="2" max="256"></label>
    </div>
    <div class="form2"><label>Venue<input name="venue"></label><label>City<input name="city"></label><label>State<input name="state"></label></div>
    <div class="form2"><label>Min DUPR (optional)<input type="number" step="0.05" min="1" max="8" name="minRating" value="3.0"></label><label>Max DUPR (optional)<input type="number" step="0.05" min="1" max="8" name="maxRating" value="4.0"></label></div>
    <label class="check"><input type="checkbox" name="submitToDupr" checked> Send results to DUPR</label>
    <label class="check"><input type="checkbox" name="requireDuprVerified" checked> DUPR-connected players only</label>
    <label class="check"><input type="checkbox" name="duprPlusOnly"> DUPR+ members only</label>
    <div id="dupr-club"></div>
    <div class="form2"><label>Entry fee per player ($)<input type="number" step="1" min="0" name="fee" value="0"></label>${clubs.length ? `<label>Club member price ($, optional)<input type="number" step="1" min="0" name="memberFee"></label>` : ""}</div>
    ${state.me.payouts.ready ? `<p class="small" style="color:var(--lime)">✓ You're set up to charge entry fees. <a href="#/payouts">Payment settings</a></p>` : `<p class="small muted">Charging a fee? Choose how players pay you in <a href="#/payouts">Payment settings</a> first.</p>`}
    <label class="check"><input type="checkbox" name="listed" checked> Show on the public page, so people can find it without an account</label>
    <label class="check"><input type="checkbox" name="openNow" checked> Open registration now</label>
    <button class="btn block" type="submit">Create</button></form>`;
  // Only clubs where DUPR says this player is a director or organizer.
  const mine = await api("GET", "/v1/dupr/clubs").catch((e) => ({ clubs: [], note: `DUPR clubs: ${e.message}` }));
  const slot = document.getElementById("dupr-club");
  if (slot && !mine.clubs.length && mine.note) slot.innerHTML = `<p class="small muted" style="margin:0">DUPR club: none to choose. ${esc(mine.note)}</p>`;
  if (slot && mine.clubs.length) slot.innerHTML = `<label>Send results for a DUPR club (optional)<select name="duprClubId"><option value="">No DUPR club</option>${mine.clubs.map((c) => `<option value="${esc(c.clubId)}">${esc(c.name)}</option>`).join("")}</select></label>`;
}

async function submitCreate(form) {
  const fd = new FormData(form), num = (k) => (fd.get(k) === "" || fd.get(k) == null ? undefined : Number(fd.get(k)));
  const body = {
    kind: fd.get("kind"), style: fd.get("style"), format: fd.get("format"), name: fd.get("name"), description: fd.get("description"),
    clubId: fd.get("clubId") || undefined, startDate: fd.get("startDate"), weeks: num("weeks"), roundDays: num("roundDays"), gamesPerMatch: num("gamesPerMatch"),
    capacity: num("capacity"), venue: fd.get("venue"), city: fd.get("city"), state: fd.get("state"), minRating: num("minRating"), maxRating: num("maxRating"),
    feeCents: Math.round((num("fee") ?? 0) * 100), memberFeeCents: num("memberFee") != null ? Math.round(num("memberFee") * 100) : undefined,
    submitToDupr: fd.get("submitToDupr") === "on", requireDuprVerified: fd.get("requireDuprVerified") === "on",
    listed: fd.get("listed") === "on", duprPlusOnly: fd.get("duprPlusOnly") === "on", duprClubId: fd.get("duprClubId") || undefined,
  };
  const r = await run(() => api("POST", "/v1/events", body));
  if (!r) return;
  if (fd.get("openNow") === "on") {
    if (isPaid(r.event) && !state.me.payouts.ready) toast("Saved as a draft. Choose how players pay you in Payment settings, then open registration.", true);
    else await run(() => api("POST", `/v1/events/${r.event.id}/publish`));
  }
  go(`#/events/${r.event.id}`);
}

// ---------- chats ----------
async function chats(parts) {
  if (parts[0]) return chatPage(parts[0]);
  const p = await run(() => api("GET", "/v1/chats"));
  if (!p) return;
  const icon = { group: ["🔥", "var(--coral)"], club: ["🏠", "var(--sky)"], direct: ["👤", "var(--text)"], event: ["🏆", "var(--lime)"] };
  view.innerHTML = `<div class="stack" style="max-width:720px;margin:0 auto"><h1>Chats</h1>
    ${p.chats.length ? p.chats.map((c) => { const m = c.lastMessage, [ic, col] = icon[c.chat.kind] ?? icon.event;
      return `<a class="card row" href="#/chats/${esc(c.chat.id)}" style="color:var(--text)">${tile(ic, col)}<span style="flex:1;min-width:0"><span class="row between"><b>${esc(c.chat.title)}</b><span class="small muted">${ago(m?.createdAt ?? c.chat.lastMessageAt)}</span></span>
        <span class="row between"><span class="small muted ellipsis">${m ? `${m.userId ? (m.userId === state.me.user.id ? "You" : esc(first(p.players, m.userId))) : "PickleHeat"}: ${esc(m.text)}` : "No messages yet"}</span>${c.unread ? `<span class="badge">${c.unread}</span>` : ""}</span></span></a>`; }).join("")
      : empty("No chats yet", "Join a league or tournament and its chat shows up here. Each Heat Climb round also gets a heat chat.")}</div>`;
}

async function chatPage(id) {
  const render = async () => {
    const p = await api("GET", `/v1/chats/${encodeURIComponent(id)}/messages`).catch(() => null);
    if (!p) return;
    const list = document.getElementById("msgs");
    const atBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    const me = state.me.user.id;
    const html = p.messages.map((m) => {
      if (!m.userId) return `<div class="bot">${esc(m.text)}</div>`;
      const mine = m.userId === me;
      const reacts = Object.entries(m.reactions).filter(([, v]) => v.length);
      return `<div class="msg ${mine ? "mine" : ""}">${mine ? "" : avatar(p.players[m.userId], 28)}<div><div class="small muted">${mine ? "" : esc(first(p.players, m.userId))}</div>
        <div class="bubble">${esc(m.text)}</div>
        <div class="row" style="gap:4px;margin-top:2px">${reacts.map(([e, v]) => `<button class="react ${v.includes(me) ? "on" : ""}" data-act="react" data-chat="${esc(id)}" data-id="${esc(m.id)}" data-emoji="${esc(e)}">${esc(e)} ${v.length}</button>`).join("")}
        <button class="react add" data-act="react-menu" data-chat="${esc(id)}" data-id="${esc(m.id)}" aria-label="React">＋</button><button class="react add" data-act="msg-menu" data-chat="${esc(id)}" data-id="${esc(m.id)}" data-user="${esc(m.userId)}" data-name="${esc(first(p.players, m.userId))}" data-mine="${mine ? 1 : ""}" data-mod="${p.canModerate ? 1 : ""}" aria-label="More">⋯</button><span class="tiny muted">${new Date(m.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span></div></div></div>`;
    }).join("");
    if (!document.getElementById("msgs")) {
      view.innerHTML = `<div class="chat"><div class="row between"><h2>${esc(p.chat.title)}</h2>${p.chat.eventId ? `<a class="small" href="#/events/${esc(p.chat.eventId)}">Open event ›</a>` : ""}</div>
        <div id="msgs" class="msgs"></div>
        <form class="row" data-form="message" data-chat="${esc(id)}"><input name="text" placeholder="Message" autocomplete="off" style="flex:1" maxlength="2000"><button class="btn" type="submit" aria-label="Send">Send</button></form></div>`;
    }
    const el = document.getElementById("msgs");
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; if (atBottom) el.scrollTop = el.scrollHeight; }
  };
  await render();
  state.poll = setInterval(render, 4000);
  state.renderChat = render;
  refreshMe();
}

// ---------- notifications ----------
async function notifications() {
  const r = await run(() => api("GET", "/v1/notifications"));
  if (!r) return;
  view.innerHTML = `<div class="stack" style="max-width:640px;margin:0 auto"><h1>Notifications</h1>
    ${r.notifications.length ? r.notifications.map((n) => `<a class="card row" href="${n.link ? `#/${esc(n.link)}` : "#/notifications"}" style="color:var(--text);align-items:flex-start">
      <span style="width:8px;height:8px;border-radius:4px;margin-top:8px;background:${n.read ? "transparent" : "var(--coral)"}"></span><span><b>${esc(n.title)}</b><br><span class="small muted">${esc(n.body)}</span><br><span class="tiny muted">${ago(n.createdAt)}</span></span></a>`).join("")
      : empty("You're all caught up", "")}</div>`;
  await api("POST", "/v1/notifications/read", {}).catch(() => {});
  refreshMe();
}

// ---------- profile ----------
async function profile() {
  await refreshMe();
  const me = state.me, u = me.user;
  view.innerHTML = `<div class="stack" style="max-width:640px;margin:0 auto"><h1>Profile</h1>
    <div class="card stack"><div class="row">${avatar({ name: u.name }, 52)}<div><h2>${esc(u.name)}</h2><span class="small muted">${esc(u.email ?? "")}</span></div></div>
      <label>Gender (for mixed and MLP lines)<select data-change="gender"><option value="">Not set</option><option value="f" ${u.gender === "f" ? "selected" : ""}>Woman</option><option value="m" ${u.gender === "m" ? "selected" : ""}>Man</option></select></label></div>
    ${u.hasPassword && !u.emailVerified ? `<div class="card stack" style="border-color:var(--coral)"><h3>Confirm your email</h3><span class="small muted">We sent a link to ${esc(u.email)}. Confirming it lets you reset your password if you forget it.</span><button class="btn secondary" data-act="verify-send">Send the link again</button><div id="dev-link"></div></div>` : ""}
    <div class="card stack"><h3>DUPR</h3>
      ${me.dupr.connected ? `<div class="row between"><span>DUPR ID</span><b>${esc(me.dupr.duprId)}</b></div><div class="row between"><span>Doubles</span><b>${r2(me.dupr.doublesRating)}</b></div><div class="row between"><span>Singles</span><b>${r2(me.dupr.singlesRating)}</b></div>
        <div class="row"><button class="btn secondary" data-act="dupr-sync">Sync now</button><button class="btn danger" data-act="dupr-disconnect">Disconnect</button></div>` : `<a class="btn" href="#/dupr">Connect DUPR</a>`}
      <span class="small muted">Ratings update automatically. Confirmed scores go to DUPR after the organizer reviews them.</span></div>
    <div class="card stack"><h3>Tournament finder</h3>
      <button class="btn secondary" data-act="geo">Use my current location</button>
      <label>Search within <span id="dist-label">${Math.round(u.maxDistanceMiles)}</span> miles<input type="range" min="10" max="300" step="5" value="${u.maxDistanceMiles}" data-change="distance" style="height:auto;padding:0"></label>
      <span class="small muted">${u.lat != null ? "Home area set." : "Set your area to get tournament picks."}</span></div>
    <div class="card stack"><h3>Reminders</h3><label class="check"><input type="checkbox" data-change="emails" ${u.emailUpdates !== false ? "checked" : ""}> Email me when a game time is set, changed or coming up</label><span class="small muted">If you use the iPhone app, you get a notification there instead.</span></div>
    ${me.blocked?.length ? `<div class="card stack"><h3>Blocked players</h3>${me.blocked.map((b) => `<div class="row between"><span>${esc(b.name)}</span><button class="btn secondary" data-act="unblock" data-id="${esc(b.id)}">Unblock</button></div>`).join("")}</div>` : ""}
    <div class="card stack"><h3>Getting paid (organizers)</h3>${me.payouts.ready ? `<b style="color:var(--lime)">✓ Ready to charge entry fees</b>` : ""}<a class="btn secondary" href="#/payouts">Payment settings</a></div>
    <div class="card stack"><a href="../privacy.html">Privacy Policy</a><a href="../support.html">Support</a>
      ${LIVE ? "" : `<span class="small muted">Demo mode: sample data in this browser only. <button class="link" data-act="demo-reset">Reset the demo</button></span>`}
      <button class="btn secondary" data-act="signout">Sign out</button><button class="btn danger" data-act="delete-account">Delete account</button></div></div>`;
}

// ---------- actions ----------
async function evOp(op) {
  const d = state.detail, id = encodeURIComponent(d.event.id);
  const path = { publish: "publish", close: "close", schedule: "schedule", "start-round": "rounds/start" }[op];
  const ok = await run(() => api("POST", `/v1/events/${id}/${path}`));
  if (ok) {
    if (op === "start-round") { state.eventTab[d.event.id] = "heats"; delete state.roundSel[d.event.id]; }
    if (op === "schedule") state.eventTab[d.event.id] = "matches";
    route();
  }
}

const actions = {
  "demo-signin": async () => signedIn(await run(() => api("POST", "/v1/auth/apple", { identityToken: "dev:demo" }))),
  "toggle-signup": (el) => {
    signupMode = !signupMode;
    document.getElementById("name-field").hidden = !signupMode;
    document.querySelector("#email-form [name=password]").autocomplete = signupMode ? "new-password" : "current-password";
    document.getElementById("email-go").textContent = signupMode ? "Create account" : "Sign in";
    el.textContent = signupMode ? "Have an account? Sign in" : "New here? Create an account";
  },
  "connect-dupr": async () => {
    if (LIVE) {
      const r = await run(() => api("POST", "/v1/dupr/connect-session", { client: "web" }));
      if (r) location.href = r.url;
    } else {
      // Each demo account gets its own sample DUPR profile, so a second account in this browser can connect too.
      const who = state.me.user.id === "u-demo" ? "demo" : state.me.user.id.replace(/[^a-z0-9]/gi, "").slice(-6);
      if (!(await run(() => api("POST", "/v1/dupr/link", { userToken: `mock-${who}`, refreshToken: `refresh-${who}` })))) return;
      state.me = await run(() => api("GET", "/v1/me"));
      go(afterSignIn());
    }
  },
  signout: () => { store.set(null); state.me = null; state.form = null; state.recs = null; go("#/signin"); },
  "delete-account": async () => {
    if (!confirm("Delete your PickleHeat account? Results already sent to DUPR stay on DUPR.")) return;
    if (await run(() => api("DELETE", "/v1/me"))) actions.signout();
  },
  "demo-reset": async () => { await loadDemo(); await globalThis.PickleHeatDemo.reset(); actions.signout(); },
  geo: () => {
    if (!navigator.geolocation) return toast("Location isn't available in this browser.");
    navigator.geolocation.getCurrentPosition(async (p) => {
      state.me = await run(() => api("PATCH", "/v1/me", { lat: p.coords.latitude, lng: p.coords.longitude }));
      state.recs = null;
      route();
    }, () => toast("Location is off. Allow it in your browser settings."));
  },
  "events-tab": (el) => { state.eventsTab = el.dataset.k; route(); },
  "copy-join": async () => { await navigator.clipboard?.writeText(joinLink(state.detail.event.id)); toast("Link copied", true); },
  "print-qr": () => {
    const e = state.detail.event, w = window.open("", "_blank");
    if (!w) return toast("Allow pop-ups to print the QR code.");
    w.document.write(`<!doctype html><title>${esc(e.name)}</title><body style="font-family:-apple-system,Segoe UI,sans-serif;text-align:center;padding:48px"><h1 style="font-size:40px;margin:0 0 8px">${esc(e.name)}</h1><p style="font-size:22px;margin:0 0 24px">Scan to join on PickleHeat</p>${qrSvg(joinLink(e.id), { size: 420, label: "QR code to join" })}<p style="font-size:14px;color:#555;word-break:break-all">${esc(joinLink(e.id))}</p></body>`);
    w.document.close();
    w.focus();
    w.print();
  },
  "event-tab": (el) => { state.eventTab[state.detail.event.id] = el.dataset.k; route(); },
  "round-sel": (el) => { state.roundSel[state.detail.event.id] = el.dataset.k; route(); },
  share: async (el) => {
    const url = joinLink(state.detail.event.id);
    if (navigator.share) navigator.share({ title: el.dataset.name, text: `Join ${el.dataset.name} on PickleHeat`, url }).catch(() => {});
    else { await navigator.clipboard?.writeText(url); toast("Link copied", true); }
  },
  pay: (el) => pay(el.dataset.id),
  withdraw: async (el) => { if (confirm("Withdraw? Refunds are up to the organizer.") && (await run(() => api("POST", `/v1/events/${encodeURIComponent(el.dataset.id)}/withdraw`)))) route(); },
  refund: async (el) => { if (confirm("Refund this entry and remove it from the event?") && (await run(() => api("POST", `/v1/events/${encodeURIComponent(state.detail.event.id)}/entries/${encodeURIComponent(el.dataset.id)}/refund`)))) route(); },
  ev: (el) => evOp(el.dataset.op),
  "close-round": async (el) => { if (await run(() => api("POST", `/v1/rounds/${encodeURIComponent(el.dataset.id)}/close`))) route(); },
  attend: async (el) => { if (await run(() => api("POST", `/v1/rounds/${encodeURIComponent(el.dataset.id)}/attendance`, { status: el.dataset.going === "1" ? "confirmed" : "declined" }))) route(); },
  "sub-request": async (el) => { if (await run(() => api("POST", `/v1/rounds/${encodeURIComponent(el.dataset.id)}/subs`))) { toast("We've asked the league for a sub.", true); route(); } },
  "sub-accept": async (el) => { if (await run(() => api("POST", `/v1/subs/${encodeURIComponent(el.dataset.id)}/accept`))) { toast("Thanks! You're in that heat now.", true); route(); } },
  "sub-cancel": async (el) => { if (await run(() => api("POST", `/v1/subs/${encodeURIComponent(el.dataset.id)}/cancel`))) route(); },
  "score-form": (el) => { scoreForm(el.dataset.id); document.querySelector(`#m-${CSS.escape(el.dataset.id)} .score-in`)?.focus(); },
  jump: (el) => {
    const card = document.getElementById(`m-${el.dataset.id}`);
    if (!card) return;
    if (el.dataset.formOpen && card.querySelector('[data-act="score-form"]')) scoreForm(el.dataset.id);
    card.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    card.classList.add("flash");
    card.querySelector(".score-in")?.focus({ preventScroll: true });
  },
  "score-cancel": (el) => { document.querySelector(`#m-${CSS.escape(el.dataset.id)} .score-slot`).innerHTML = ""; },
  "verify-send": async () => {
    const r = await run(() => api("POST", "/v1/auth/email/verify/send"));
    if (!r) return;
    toast(LIVE ? "Sent. Check your inbox." : "Demo mode doesn't send email. Use the link below.", true);
    if (r.devLink) document.getElementById("dev-link").innerHTML = `<a class="small" href="${esc(r.devLink.slice(r.devLink.indexOf("#")))}">Open the confirmation link (demo)</a>`;
  },
  "dupr-send": async (el) => {
    const r = await run(() => api("POST", `/v1/matches/${encodeURIComponent(el.dataset.id)}/dupr/submit`));
    if (!r) return;
    if (r.match.duprStatus === "failed") toast(r.match.duprError || "DUPR didn't accept it yet.");
    else toast(r.match.duprStatus === "not_rated" ? "Nothing in this result is rated by DUPR." : "Sent to DUPR.", true);
    route();
  },
  "dupr-send-all": async (el) => {
    if (!confirm(`Send ${el.dataset.n} reviewed result${el.dataset.n === "1" ? "" : "s"} to DUPR?`)) return;
    const r = await run(() => api("POST", `/v1/events/${encodeURIComponent(state.detail.event.id)}/dupr/submit`, {}));
    if (!r) return;
    toast(r.failed ? `${r.submitted} sent. ${r.failed} need attention.` : `${r.submitted} sent to DUPR.`, !r.failed);
    route();
  },
  "dupr-skip": async (el) => {
    if (el.dataset.sent && !confirm("Take this result back from DUPR? The score still counts in PickleHeat.")) return;
    if (await run(() => api("DELETE", `/v1/matches/${encodeURIComponent(el.dataset.id)}/dupr`))) { toast(el.dataset.sent ? "Taken back from DUPR." : "This result won't be sent.", true); route(); }
  },
  "score-delete": async (el) => {
    if (!confirm("Delete this result? The match goes back to not played, and anything sent to DUPR is taken back.")) return;
    if (await run(() => api("DELETE", `/v1/matches/${encodeURIComponent(el.dataset.id)}/score`))) { toast("Result deleted.", true); route(); }
  },
  "confirm-score": async (el) => { if (await run(() => api("POST", `/v1/matches/${encodeURIComponent(el.dataset.id)}/confirm`))) { hasScored.set(); toast("It's official. Good games! 🤝", true); route(); } },
  "club-join": async (el) => { if (await run(() => api("POST", `/v1/clubs/${encodeURIComponent(el.dataset.id)}/join`))) route(); },
  "club-leave": async (el) => { if (confirm("Leave this club?") && (await run(() => api("POST", `/v1/clubs/${encodeURIComponent(el.dataset.id)}/leave`)))) route(); },
  "club-role": async (el) => { if (await run(() => api("PATCH", `/v1/clubs/${encodeURIComponent(el.dataset.id)}/members/${encodeURIComponent(el.dataset.user)}`, { role: el.dataset.role }))) route(); },
  "mark-paid": async (el) => { if (confirm("Confirm this entry? Do this only once you have the money.") && (await run(() => api("POST", `/v1/events/${encodeURIComponent(state.detail.event.id)}/entries/${encodeURIComponent(el.dataset.id)}/paid`)))) { toast("Marked as paid. They're in.", true); route(); } },
  "refund-preset": (el) => { document.getElementById("refund-policy").value = REFUNDS[Number(el.dataset.i)]; },
  "payout-onboard": async () => {
    const r = await run(() => api("POST", "/v1/payouts/onboard"));
    if (!r) return;
    if (LIVE) location.href = r.url;
    else { await api("GET", "/v1/payouts/status"); toast("Stripe connected (demo).", true); route(); }
  },
  "payout-dashboard": async () => { const r = await run(() => api("POST", "/v1/payouts/dashboard")); if (r) window.open(r.url, "_blank", "noopener"); },
  "dupr-sync": async () => { if ((state.me = (await run(() => api("POST", "/v1/dupr/sync"))) ?? state.me)) { state.form = null; toast("Synced with DUPR.", true); route(); } },
  "dupr-disconnect": async () => { if (confirm("Disconnect DUPR? You'll need to connect again to join DUPR events.")) { state.me = (await run(() => api("DELETE", "/v1/dupr/link"))) ?? state.me; route(); } },
  react: async (el) => { await run(() => api("POST", `/v1/chats/${encodeURIComponent(el.dataset.chat)}/messages/${encodeURIComponent(el.dataset.id)}/react`, { emoji: el.dataset.emoji })); state.renderChat?.(); },
  "msg-menu": (el) => {
    const d = el.dataset, at = `data-chat="${esc(d.chat)}" data-id="${esc(d.id)}" data-user="${esc(d.user)}" data-name="${esc(d.name)}"`;
    el.outerHTML = `${d.mine ? "" : `<button class="react" data-act="msg-report" ${at}>Report</button><button class="react" data-act="block" ${at}>Block ${esc(d.name)}</button>`}${d.mine || d.mod ? `<button class="react" data-act="msg-remove" ${at}>Remove</button>` : ""}`;
  },
  "msg-report": async (el) => { if (confirm("Report this message? You won't see it anymore, and the organizer and PickleHeat support will look at it.") && (await run(() => api("POST", `/v1/chats/${encodeURIComponent(el.dataset.chat)}/messages/${encodeURIComponent(el.dataset.id)}/report`, { reason: "abuse" })))) { toast("Reported. Thanks for telling us.", true); state.renderChat?.(); } },
  "msg-remove": async (el) => { if (confirm("Remove this message for everyone?") && (await run(() => api("DELETE", `/v1/chats/${encodeURIComponent(el.dataset.chat)}/messages/${encodeURIComponent(el.dataset.id)}`)))) state.renderChat?.(); },
  block: async (el) => { if (!confirm(`Block ${el.dataset.name}? You won't see their messages, and they can't message you or join your games. You can undo this in Profile.`)) return; const me = await run(() => api("POST", "/v1/blocks", { userId: el.dataset.user })); if (me) { state.me = me; toast(`${el.dataset.name} is blocked.`, true); state.renderChat?.(); } },
  unblock: async (el) => { const me = await run(() => api("DELETE", `/v1/blocks/${encodeURIComponent(el.dataset.id)}`)); if (me) { state.me = me; route(); } },
  "open-heat": (el) => { state.eventTab[el.dataset.id] = "heats"; go(`#/events/${encodeURIComponent(el.dataset.id)}`); },
  slot: async (el) => {
    const h = state.heat, k = el.dataset.k, next = new Set(h.mine);
    next.has(k) ? next.delete(k) : next.add(k);
    h.mine = next; // quick taps build on each other
    el.classList.toggle("on");
    await run(() => api("PUT", `/v1/groups/${encodeURIComponent(h.group.id)}/times`, { slots: [...next] }));
    clearTimeout(state.slotTimer);
    state.slotTimer = setTimeout(() => { if (location.hash.startsWith("#/events/") && document.querySelector(".heat-times") && !document.querySelector("#play-slot form")) { const y = scrollY; route().then(() => scrollTo(0, y)); } }, 900);
  },
  "play-form": (el) => {
    const { group: g, times, venue } = state.heat, [day, part] = (el.dataset.k ?? g.play?.at.replace("T", ":") ?? times.days[0]).split(":");
    const time = el.dataset.k ? PARTS.find((p) => p[0] === part)[3] : g.play?.at.slice(11) ?? "18:00";
    const box = document.getElementById("play-slot");
    box.innerHTML = `<form class="stack" data-form="play" style="gap:8px;border-top:1px solid var(--line);padding-top:10px"><h3>Set the time and place</h3><div class="form2"><label>Day<input type="date" name="date" required min="${localToday()}" value="${day}"></label><label>Time<input type="time" name="time" required value="${time}"></label></div><label>Courts<input name="place" maxlength="120" value="${esc(g.play?.place ?? venue)}"></label><div class="row"><button class="btn" type="submit">Tell everyone</button><button class="btn secondary" type="button" data-act="play-cancel">Cancel</button></div></form>`;
    box.querySelector("[name=time]").focus();
  },
  "play-cancel": () => { document.getElementById("play-slot").innerHTML = ""; },
  "play-clear": async () => { if (confirm("Clear the time? Everyone in the heat is told.") && (await run(() => api("DELETE", `/v1/groups/${encodeURIComponent(state.heat.group.id)}/play`)))) route(); },
  calendar: (el) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([calendarFile(el.dataset.title, el.dataset.at, el.dataset.place)], { type: "text/calendar" }));
    a.download = "pickleheat.ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  },
  "game-join": async (el) => { if (await run(() => api("POST", `/v1/games/${encodeURIComponent(el.dataset.id)}/join`))) { toast("You're in. See you on the court!", true); route(); } },
  "game-leave": async (el) => { if (confirm(el.dataset.host ? "Cancel this game? Everyone in it is told." : "Give up your spot?") && (await run(() => api("POST", `/v1/games/${encodeURIComponent(el.dataset.id)}/leave`)))) route(); },
  "game-share": async (el) => {
    const url = `${location.origin}${location.pathname}#/games/${el.dataset.id}`;
    if (navigator.share) navigator.share({ title: "Open play", text: "Join my pickleball game", url }).catch(() => {});
    else { await navigator.clipboard?.writeText(url); toast("Link copied", true); }
  },
  "react-menu": (el) => {
    const pick = ["👍", "🔥", "😂", "🏓", "❤️", "👏"];
    el.outerHTML = pick.map((e) => `<button class="react" data-act="react" data-chat="${esc(el.dataset.chat)}" data-id="${esc(el.dataset.id)}" data-emoji="${e}">${e}</button>`).join("");
  },
};

const forms = {
  play: async (form) => {
    const fd = new FormData(form);
    if (await run(() => api("PUT", `/v1/groups/${encodeURIComponent(state.heat.group.id)}/play`, Object.fromEntries(fd)))) { toast("Set. Everyone in your heat knows.", true); route(); }
  },
  game: async (form) => {
    const b = Object.fromEntries(new FormData(form));
    for (const k of ["spots", "minRating", "maxRating"]) b[k] = b[k] === "" ? undefined : Number(b[k]);
    const r = await run(() => api("POST", "/v1/games", b));
    if (r) { toast("Posted. Share the link to fill it.", true); go(`#/games/${r.game.id}`); }
  },
  "next-season": async (form) => {
    const r = await run(() => api("POST", `/v1/events/${encodeURIComponent(state.detail.event.id)}/next-season`, { startDate: new FormData(form).get("startDate") }));
    if (r) { toast("Draft ready. Open registration when you are.", true); go(`#/events/${r.event.id}`); }
  },
  forgot: async (form) => {
    const email = new FormData(form).get("email");
    const r = await run(() => api("POST", "/v1/auth/password/forgot", { email }));
    if (!r) return;
    view.innerHTML = authCard(`<h1>Check your email</h1>
      <p class="muted">If ${esc(email)} has a PickleHeat password, a reset link is on its way. It works once and expires in 30 minutes.</p>
      ${LIVE ? "" : `<p class="small muted">Demo mode doesn't send email.${r.devLink ? ` <a href="${esc(r.devLink.slice(r.devLink.indexOf("#")))}">Open the reset link</a>` : " Create an account with email first to try this."}</p>`}
      <a href="#/signin" class="small">Back to sign in</a>`);
  },
  reset: async (form) => {
    const fd = new FormData(form);
    const r = await api("POST", "/v1/auth/password/reset", { token: fd.get("token"), password: fd.get("password") }).catch((e) => { toast(e.message || "Something went wrong"); return null; });
    if (r) { toast("Password changed.", true); await signedIn(r); }
  },
  score: submitScore,
  register: submitRegister,
  "pay-settings": savePaySettings,
  create: submitCreate,
  club: async (form) => {
    const fd = new FormData(form);
    const r = await run(() => api("POST", "/v1/clubs", { name: fd.get("name"), description: fd.get("description"), city: fd.get("city"), state: fd.get("state") }));
    if (r) go(`#/clubs/${r.summary.club.id}`);
  },
  invite: async (form) => {
    const r = await run(() => api("POST", `/v1/events/${encodeURIComponent(state.detail.event.id)}/invites`, { csv: new FormData(form).get("csv") }));
    if (r) { toast(`Invited ${r.added}. ${r.joinedNow} joined right away.`, true); route(); }
  },
  message: async (form) => {
    const input = form.querySelector("input"), text = input.value.trim();
    if (!text) return;
    input.value = "";
    await run(() => api("POST", `/v1/chats/${encodeURIComponent(form.dataset.chat)}/messages`, { text }));
    state.renderChat?.();
  },
};

document.addEventListener("click", (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el || !actions[el.dataset.act]) return;
  ev.preventDefault();
  actions[el.dataset.act](el);
});

document.addEventListener("submit", async (ev) => {
  const form = ev.target;
  if (form.id === "email-form") {
    ev.preventDefault();
    const fd = new FormData(form);
    const body = { email: fd.get("email"), password: fd.get("password"), ...(signupMode ? { name: fd.get("name") || undefined } : {}) };
    return signedIn(await run(() => api("POST", signupMode ? "/v1/auth/signup" : "/v1/auth/login", body)));
  }
  const handler = forms[form.dataset.form];
  if (!handler) return;
  ev.preventDefault();
  const btn = form.querySelector("[type=submit]");
  if (btn) btn.disabled = true;
  try { await handler(form); } finally { if (btn) btn.disabled = false; }
});

document.addEventListener("change", async (ev) => {
  const el = ev.target.closest("[data-change]");
  if (!el) return;
  const k = el.dataset.change;
  if (k === "style") {
    document.getElementById("style-blurb").textContent = BLURB[el.value];
    const fmt = el.form.elements.format;
    for (const o of fmt.options) o.disabled = individual(el.value) && !["doubles", "mixed"].includes(o.value);
    if (fmt.selectedOptions[0]?.disabled) fmt.value = "doubles";
    el.form.elements.gamesPerMatch.value = individual(el.value) ? 2 : 1;
  } else if (k === "find") {
    state.findBy[el.name] = el.value.trim();
    find();
  } else if (k === "listed") {
    if (await run(() => api("PUT", `/v1/events/${encodeURIComponent(state.detail.event.id)}/listing`, { listed: el.checked }))) { state.found = null; toast(el.checked ? "On the public page." : "Off the public page.", true); } else el.checked = !el.checked;
  } else if (k === "emails") {
    state.me = (await run(() => api("PATCH", "/v1/me", { emailUpdates: el.checked }))) ?? state.me;
  } else if (k === "gender") {
    state.me = (await run(() => api("PATCH", "/v1/me", { gender: el.value || null }))) ?? state.me;
  } else if (k === "distance") {
    state.me = (await run(() => api("PATCH", "/v1/me", { maxDistanceMiles: Number(el.value) }))) ?? state.me;
    state.recs = null;
  }
});
document.addEventListener("input", (ev) => {
  if (ev.target.dataset?.change === "fee-calc") document.getElementById("fee-calc").innerHTML = feeTable(Math.round(Number(ev.target.value) * 100), state.payFee);
  if (ev.target.dataset?.change === "distance") document.getElementById("dist-label").textContent = ev.target.value;
});

// ---------- insights ----------
async function insights() {
  if (!state.form) state.form = await run(() => api("GET", "/v1/me/form"));
  const p = state.form;
  if (!p) return (view.innerHTML = `<p class="card">Couldn't load your insights.</p>`);
  const f = p.form, i = p.insights, t = i.traits;
  const headline = { Hot: "Hot streak", Rising: "Rising", Steady: "Steady", Cooling: "Cooling off", Cold: "Cold spell" };
  const pct = f ? Math.round(Math.abs(f.weightedResidual) * 100) : 0;
  const bars = f ? [...f.residuals].reverse().map((r) => { const h = Math.max(6, Math.round(Math.abs(r) * 480)); return `<div class="bar"><i style="height:${Math.min(60, h)}px;background:${r >= 0 ? "var(--lime)" : "var(--coral)"};${r >= 0 ? "bottom:60px" : "top:60px"}"></i></div>`; }).join("") : "";
  const meter = (name, note, v) => `<div class="stack" style="gap:6px"><div class="row between small"><b>${name}</b><span class="muted">${note}</span></div><div class="meter" role="img" aria-label="${name} ${v} of 100"><i style="width:${v}%;background:${v >= 60 ? "var(--lime)" : v >= 40 ? "var(--sky)" : "var(--coral)"}"></i></div></div>`;
  const stat = (k, v) => `<div class="card"><div class="small muted">${k}</div><div style="font-family:var(--display);font-size:28px;font-weight:700">${v}</div></div>`;
  view.innerHTML = `<div class="stack"><h1>Form &amp; Insights</h1><div class="grid">
    <div class="card stack">${f ? `<div class="row">${ring(f.score, "Form", 96, labelColor(f.label), "var(--line)")}<div><h2 style="color:${labelColor(f.label)}">${headline[f.label]}</h2>
      <p class="small muted">${pct === 0 ? "Playing right at your rating." : `Winning ${pct}% ${f.weightedResidual > 0 ? "more" : "fewer"} points than your rating predicts.`}${f.previousScore != null && f.previousScore !== f.score ? ` ${f.score > f.previousScore ? "Up" : "Down"} from ${f.previousScore} two matches ago.` : ""}</p></div></div>
      <div class="row between"><span class="tiny muted">Performance vs expected</span><span class="small muted">oldest → newest</span></div><div class="bars" role="img" aria-label="Point share vs expected per match">${bars}</div>` : `<p>Play at least 3 DUPR matches to unlock your Form score.</p>`}</div>
    <div class="stack"><div class="actions">${stat("Record", `${i.record.wins}–${i.record.losses}`)}${stat("Point share", Math.round(i.pointShare * 100) + "%")}${stat("Close games (±2)", `${i.closeGames.wins}–${i.closeGames.losses}`)}${stat("vs higher-rated", `${i.vsHigherRated.wins}–${i.vsHigherRated.losses}`)}</div>
      <div class="card stack"><span class="tiny muted">Player DNA</span>${meter("Clutch", "Wins tight games", t.clutch)}${meter("Consistency", "Low swing", t.consistency)}${meter("Giant-killer", "vs higher DUPR", t.giantKiller)}${meter("Momentum", "Form trend", t.momentum)}</div>
      <div class="card" style="background:rgba(92,200,255,.12);border-color:rgba(92,200,255,.35)">💡 ${esc(i.tip)}</div></div></div>
    <h2>Recent DUPR matches</h2><div class="grid">${p.matches.slice(0, 10).map((m) => { const w = won(m); return `<div class="card row"><span class="wl" style="background:${w ? "var(--lime)" : "var(--coral)"}">${w ? "W" : "L"}</span><span style="flex:1;min-width:0"><b>${m.games.map((g) => `${g.us}–${g.them}`).join(", ")}</b><br><span class="small muted">${[m.partnerName && "w/ " + esc(m.partnerName), m.opponentNames && "vs " + esc(m.opponentNames.join(" & "))].filter(Boolean).join(" · ")}</span></span><span class="small muted">${new Date(m.playedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span></div>`; }).join("")}</div>
    <p class="small muted">How Form works: for each of your last 8 DUPR matches, PickleHeat compares the share of points you won with the share your team's rating gap predicts. Recent matches count more. 50 means playing exactly at your rating.</p></div>`;
}

function won(m) {
  let a = 0, b = 0, pa = 0, pb = 0;
  for (const g of m.games) { pa += g.us; pb += g.them; if (g.us > g.them) a++; else if (g.them > g.us) b++; }
  return a !== b ? a > b : pa > pb;
}


route();
