import { COLORS } from "./colors.js";
import { initials } from "./ui.js";
import { SERVICES, fetchClaudeChat, getService } from "./services.js";
import { deriveKey, exportKey, importKey, newSalt, open, seal, sha256 } from "./vault.js";

const STATE_KEY = "state";
const V1_KEY = "accounts";
const KEY_KEY = "vaultKey";
const BACKUP_FORMAT = "claude-account-switcher-backup";

class UserError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// ---------- one change at a time ----------
let tail = Promise.resolve();
function locked(fn) {
  const run = tail.then(fn);
  tail = run.catch(() => {});
  return run;
}
// Raised by everything that replaces the browser's login, so a slow lookup
// started before it cannot be credited to the new account.
let epoch = 0;

// ---------- state ----------
async function load() {
  const data = await chrome.storage.local.get([STATE_KEY, V1_KEY]);
  if (data[STATE_KEY]) return data[STATE_KEY];
  const state = { v: 2, vault: null, accounts: [] };
  for (const old of data[V1_KEY] || []) {
    if (!old?.label || !Array.isArray(old.cookies)) continue;
    const cookies = old.cookies.filter((c) => c?.name && !isBrowserCookie(c.name));
    state.accounts.push({
      id: old.id || crypto.randomUUID(),
      service: "claude",
      label: old.label,
      color: COLORS[state.accounts.length % COLORS.length],
      identity: null,
      signature: await signature(getService("claude"), cookies),
      cookies,
      savedAt: old.savedAt || Date.now(),
      lastUsedAt: old.usage?.lastSwitchedAt || null,
    });
  }
  await store(state);
  await chrome.storage.local.remove(V1_KEY);
  return state;
}

const store = (state) => chrome.storage.local.set({ [STATE_KEY]: state });

async function sessionKey(state) {
  if (!state.vault) return null;
  const raw = (await chrome.storage.session.get(KEY_KEY))[KEY_KEY];
  return raw ? importKey(raw) : null;
}

async function requireUnlocked(state) {
  const key = await sessionKey(state);
  if (state.vault && !key) throw new UserError("Enter your passphrase first.", "locked");
  return key;
}

async function putCookies(account, cookies, key) {
  delete account.cookies;
  delete account.sealed;
  if (key) account.sealed = await seal(key, cookies);
  else account.cookies = cookies;
}

const takeCookies = (account, key) => (account.sealed ? open(key, account.sealed) : account.cookies);

// ---------- settings ----------
const DEFAULTS = { background: true, notify: false, autolock: 0, hideEmail: false, whatsNew: true };
const settingsOf = (state) => ({ ...DEFAULTS, ...state.settings });

async function setSettings(changes) {
  await locked(async () => {
    const state = await load();
    const next = settingsOf(state);
    if (typeof changes.background === "boolean") next.background = changes.background;
    if (typeof changes.hideEmail === "boolean") next.hideEmail = changes.hideEmail;
    if (typeof changes.whatsNew === "boolean") next.whatsNew = changes.whatsNew;
    if (typeof changes.notify === "boolean") next.notify = changes.notify;
    if ([0, 15, 60, 240].includes(changes.autolock)) next.autolock = changes.autolock;
    state.settings = next;
    await store(state);
  });
  await setUpPolling();
  await postponeAutolock();
}

export const showsWhatsNew = async () => settingsOf(await locked(load)).whatsNew;

export async function setUpPolling() {
  const { background } = settingsOf(await locked(load));
  if (!background) await chrome.alarms.clear("poll");
  else if (!(await chrome.alarms.get("poll"))) await chrome.alarms.create("poll", { periodInMinutes: 30 });
}

async function postponeAutolock() {
  const state = await locked(load);
  const { autolock } = settingsOf(state);
  if (state.vault && autolock && (await sessionKey(state))) {
    await chrome.alarms.create("autolock", { delayInMinutes: autolock });
  } else {
    await chrome.alarms.clear("autolock");
  }
}

// ---------- usage ----------
const WEEK = 7 * 86400e3;

function recordUsage(account, usage) {
  account.usage = usage;
  const history = (account.history || []).filter((h) => h.at > usage.at - WEEK);
  const last = history.at(-1);
  const entry = { at: usage.at, session: usage.session?.percent ?? null, week: usage.week?.percent ?? null };
  // Opening the popup often should not fill the list. Keep the highest value of each half hour.
  if (last && usage.at - last.at < 25 * 60e3) {
    last.session = Math.max(last.session ?? 0, entry.session ?? 0);
    last.week = Math.max(last.week ?? 0, entry.week ?? 0);
  } else {
    history.push(entry);
  }
  account.history = history;
}

async function planResetAlarms(account) {
  for (const kind of ["session", "week"]) {
    const name = `reset:${kind}:${account.id}`;
    const bucket = account.usage?.[kind];
    const at = bucket?.resetsAt ? Date.parse(bucket.resetsAt) : NaN;
    if (bucket?.percent >= 80 && at > Date.now()) await chrome.alarms.create(name, { when: at + 5000 });
    else await chrome.alarms.clear(name);
  }
}

async function announceReset(kind, id) {
  const state = await locked(load);
  const account = state.accounts.find((a) => a.id === id);
  if (!account || !settingsOf(state).notify || !(await chrome.permissions.contains({ permissions: ["notifications"] }))) return;
  const service = getService(account.service);
  const current = findAccount(state, service, await signature(service, await readCookies(service)));
  await chrome.notifications.create(`reset:${id}`, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: account.label,
    message: `The ${account.usage?.[kind]?.name || (kind === "session" ? "session" : "weekly")} limit has reset.`,
    buttons: current?.id === id ? [] : [{ title: `Switch to ${account.label}` }],
  });
}

export async function onAlarm(name) {
  if (name === "poll") {
    for (const service of await enabledServices()) if (service.hasUsage) await handle({ op: "sync", args: { service: service.id } });
    return;
  }
  if (name === "autolock") return lock();
  const [, kind, id] = /^reset:(\w+):(.+)$/.exec(name) || [];
  if (id) return announceReset(kind, id);
}

// ---------- cookies ----------
// Bot-check cookies belong to the browser, not to an account. Replaying old ones triggers new checks.
function isBrowserCookie(name) {
  return /^(__cf|_cfuvid|cf_)/.test(name);
}

function cookieUrl(cookie) {
  return `https://${cookie.domain.replace(/^\./, "")}${cookie.path || "/"}`;
}

async function readCookies(service) {
  const lists = await Promise.all(service.domains.map((domain) => chrome.cookies.getAll({ domain })));
  return lists
    .flat()
    .filter((c) => !isBrowserCookie(c.name))
    .map(({ name, value, domain, path, secure, httpOnly, sameSite, hostOnly, session, expirationDate }) => ({
      name, value, domain, path, secure, httpOnly, sameSite, hostOnly, session, expirationDate,
    }));
}

async function signature(service, cookies) {
  const session = cookies.filter((c) => service.isSession(c.name) && c.value);
  if (!session.length) return null;
  return sha256(session.map((c) => `${c.name}=${c.value}`).sort().join(";"));
}

async function clearCookies(service) {
  const cookies = await readCookies(service);
  await Promise.all(cookies.map((c) => chrome.cookies.remove({ url: cookieUrl(c), name: c.name })));
}

async function writeCookies(cookies) {
  const now = Date.now() / 1000;
  for (const c of cookies) {
    if (!c.session && c.expirationDate && c.expirationDate <= now) continue;
    const details = {
      url: cookieUrl(c),
      name: c.name,
      value: c.value,
      path: c.path || "/",
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      sameSite: c.sameSite || "unspecified",
    };
    if (!c.hostOnly) details.domain = c.domain;
    if (!c.session && c.expirationDate) details.expirationDate = c.expirationDate;
    try {
      await chrome.cookies.set(details);
    } catch (e) {
      console.debug("Cookie skipped:", c.name, e.message);
    }
  }
}

// Replaces the browser's login. If the new one does not take, the old one is put back.
async function replaceLogin(service, cookies) {
  const before = await readCookies(service);
  const wanted = await signature(service, cookies);
  epoch++;
  await clearCookies(service);
  await writeCookies(cookies);
  if ((await signature(service, await readCookies(service))) === wanted) return;
  await clearCookies(service);
  await writeCookies(before);
  throw new UserError("Chrome did not accept this saved login, so you are still on the previous one.", "rejected");
}

// ---------- who is signed in ----------
async function identify(service) {
  if (!service.identify) return { status: "unknown" };
  try {
    return await service.identify();
  } catch (e) {
    console.debug("Lookup failed:", service.id, e.message);
    return { status: "unknown" };
  }
}

function findAccount(state, service, sig, who) {
  const own = state.accounts.filter((a) => a.service === service.id);
  return (
    own.find((a) => sig && a.signature === sig) ||
    own.find((a) => who?.identity && a.identity === who.identity) ||
    null
  );
}

// Stores the newest cookies and details of the account the browser is signed in to.
async function capture(account, cookies, sig, who, key) {
  await putCookies(account, cookies, key);
  account.signature = sig;
  account.refreshedAt = Date.now();
  account.expired = false;
  if (who?.status !== "ok") return;
  account.identity = who.identity || account.identity;
  account.email = who.email || account.email;
  account.plan = who.plan || null;
  if (who.usage) {
    recordUsage(account, who.usage);
    await planResetAlarms(account);
  }
}

// ---------- tabs ----------
async function serviceTabs(service) {
  const tabs = await chrome.tabs.query({ url: service.tabs });
  const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs.sort((a, b) => (b.id === front?.id) - (a.id === front?.id) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
}

async function openTabs(service, tabs, url) {
  if (!tabs.length) {
    await chrome.tabs.create({ url });
    return;
  }
  await chrome.tabs.update(tabs[0].id, { url, active: true });
  await Promise.all(tabs.slice(1).map((t) => chrome.tabs.update(t.id, { url: service.home })));
}

// ---------- badge ----------
export async function updateBadges() {
  const state = await locked(load);
  for (const service of await enabledServices()) {
    const account = findAccount(state, service, await signature(service, await readCookies(service)));
    for (const tab of await chrome.tabs.query({ url: service.tabs })) {
      try {
        await chrome.action.setBadgeText({ tabId: tab.id, text: account ? initials(account.label) : "" });
        if (account) {
          await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: account.color });
          await chrome.action.setBadgeTextColor({ tabId: tab.id, color: "#ffffff" });
        }
      } catch {
        // The tab was closed in the meantime.
      }
    }
  }
}

// ---------- right-click menu ----------
let menuTail = Promise.resolve();
export function updateMenu() {
  menuTail = menuTail.then(async () => {
    const state = await locked(load);
    await chrome.contextMenus.removeAll();
    const add = (item) => chrome.contextMenus.create({ contexts: ["action"], ...item }, () => void chrome.runtime.lastError);
    for (const service of await enabledServices()) {
      const accounts = state.accounts.filter((a) => a.service === service.id);
      if (!accounts.length) continue;
      const current = findAccount(state, service, await signature(service, await readCookies(service)));
      add({ id: service.id, title: `Switch ${service.name} account` });
      for (const a of accounts) {
        add({ id: `switch:${a.id}`, parentId: service.id, type: "checkbox", checked: a.id === current?.id, title: a.label.replace(/&/g, "&&") });
      }
    }
  }).catch((e) => console.debug("Menu:", e.message));
  return menuTail;
}

async function decorate() {
  await updateBadges();
  await updateMenu();
}

// Switches without the popup. If a decision is needed, the popup opens and asks.
export async function switchFromOutside(id) {
  const result = await handle({ op: "switchTo", args: { id } });
  if (!result.ok) {
    const account = (await locked(load)).accounts.find((a) => a.id === id);
    if (account) await chrome.storage.local.set({ lastService: account.service });
    await chrome.storage.session.set({ pending: { id, code: result.code, error: result.error } });
    try {
      await chrome.action.openPopup();
    } catch {
      await chrome.action.setBadgeText({ text: "!" });
    }
  }
  await updateMenu();
}

// ---------- chat ----------
const CHAT_URL = /^https:\/\/claude\.ai\/chat\/([0-9a-f-]{36})/;

async function openChatId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return CHAT_URL.exec(tab?.url || "")?.[1] || null;
}

async function copyChat() {
  const id = await openChatId();
  if (!id) throw new UserError("Open a Claude chat first.");
  const chat = await fetchClaudeChat(id);
  if (!chat) throw new UserError("Claude did not hand over this chat. Reload the page and try again.");
  return chat;
}

// ---------- operations ----------
async function enabledServices() {
  const checks = await Promise.all(SERVICES.map((s) => chrome.permissions.contains({ origins: s.origins })));
  return SERVICES.filter((_, i) => checks[i]);
}

function publicAccount({ cookies, sealed, signature: _sig, ...rest }) {
  return rest;
}

async function overview({ service: id }) {
  const state = await locked(load);
  const enabled = await enabledServices();
  const service = enabled.find((s) => s.id === id) || enabled[0];
  const base = {
    services: SERVICES.map((s) => ({ id: s.id, name: s.name, hasUsage: Boolean(s.hasUsage), beta: Boolean(s.beta), enabled: enabled.includes(s) })),
    service: service?.id || null,
    hasPassphrase: Boolean(state.vault),
    locked: Boolean(state.vault) && !(await sessionKey(state)),
    settings: settingsOf(state),
    canNotify: await chrome.permissions.contains({ permissions: ["notifications"] }),
    canCopyChat: service?.id === "claude" && Boolean(await openChatId()),
  };
  if (!service) return { ...base, accounts: [], signedIn: false, currentId: null };
  const sig = await signature(service, await readCookies(service));
  return {
    ...base,
    accounts: state.accounts.filter((a) => a.service === service.id).map(publicAccount),
    signedIn: Boolean(sig),
    currentId: findAccount(state, service, sig)?.id || null,
  };
}

// Asks the service who is signed in and refreshes the matching saved account.
async function sync({ service: id }) {
  const service = getService(id);
  const started = epoch;
  if (!(await signature(service, await readCookies(service)))) return { who: null };
  const who = await identify(service);
  await locked(async () => {
    if (epoch !== started) return;
    const state = await load();
    const cookies = await readCookies(service);
    const sig = await signature(service, cookies);
    if (!sig) return;
    const account = findAccount(state, service, sig, who);
    if (!account) return;
    if (who.status === "signed-out") {
      account.expired = true;
    } else {
      const key = await sessionKey(state);
      if (state.vault && !key) return;
      await capture(account, cookies, sig, who, key);
    }
    await store(state);
  });
  await decorate();
  return { who: { status: who.status, email: who.email || null, name: who.name || null } };
}

async function save({ service: id, label, color }) {
  const service = getService(id);
  label = String(label || "").trim().slice(0, 40);
  if (!label) throw new UserError("Give this account a name.");
  const who = await identify(service);
  const result = await locked(async () => {
    const state = await load();
    const key = await requireUnlocked(state);
    const cookies = await readCookies(service);
    const sig = await signature(service, cookies);
    if (!sig || who.status === "signed-out") {
      throw new UserError(`You are not signed in to ${service.name}. Sign in there, then save.`);
    }
    let account = findAccount(state, service, sig, who);
    if (!account) {
      account = { id: crypto.randomUUID(), service: id, identity: null, savedAt: Date.now(), lastUsedAt: Date.now() };
      state.accounts.push(account);
    }
    account.label = label;
    account.color = COLORS.includes(color) ? color : account.color || nextColor(state, id);
    await capture(account, cookies, sig, who, key);
    await store(state);
    return { id: account.id };
  });
  await decorate();
  return result;
}

function nextColor(state, service) {
  const used = state.accounts.filter((a) => a.service === service).map((a) => a.color);
  return COLORS.find((c) => !used.includes(c)) || COLORS[used.length % COLORS.length];
}

// Saves the login that is about to be replaced. Returns false if it belongs to no saved account.
async function keepCurrent(state, service, key, tabs) {
  let cookies = await readCookies(service);
  let sig = await signature(service, cookies);
  if (!sig) return true;
  let who = null;
  let account = findAccount(state, service, sig);
  if (!account) {
    who = await identify(service);
    if (who.status === "signed-out") return true;
    cookies = await readCookies(service);
    sig = await signature(service, cookies);
    account = findAccount(state, service, sig, who);
  }
  if (!account) return false;
  if (!account.expired) await capture(account, cookies, sig, who, key);
  if (tabs[0]) account.tabUrl = tabs[0].url;
  return true;
}

async function leave(service, state, key, discard) {
  const tabs = await serviceTabs(service);
  const kept = await keepCurrent(state, service, key, tabs);
  if (!kept && !discard) throw new UserError("The current login is not saved.", "unsaved");
  return tabs;
}

async function switchTo({ id, discard }) {
  await locked(async () => {
    const state = await load();
    const key = await requireUnlocked(state);
    const account = state.accounts.find((a) => a.id === id);
    if (!account) throw new UserError("This account no longer exists.");
    const service = getService(account.service);
    const cookies = await takeCookies(account, key);
    const now = Date.now() / 1000;
    const usable = cookies.some((c) => service.isSession(c.name) && (c.session || !c.expirationDate || c.expirationDate > now));
    if (!usable) {
      account.expired = true;
      await store(state);
      throw new UserError(`The saved login for ${account.label} has expired. Sign in to it again on the site, then open this popup.`, "expired");
    }
    const tabs = await leave(service, state, key, discard);
    await store(state);
    await replaceLogin(service, cookies);
    account.lastUsedAt = Date.now();
    await store(state);
    await openTabs(service, tabs, account.tabUrl || service.home);
  });
  await decorate();
}

// Clears the login in this browser only. Signing out on the site would end the saved session too.
async function startNew({ service: id, discard }) {
  const service = getService(id);
  await locked(async () => {
    const state = await load();
    const key = await requireUnlocked(state);
    const tabs = await leave(service, state, key, discard);
    await store(state);
    epoch++;
    await clearCookies(service);
    await openTabs(service, tabs, service.login);
  });
  await decorate();
}

async function edit({ id, label, color, note }) {
  await locked(async () => {
    const state = await load();
    const account = state.accounts.find((a) => a.id === id);
    label = String(label || "").trim().slice(0, 40);
    if (!label) throw new UserError("Give this account a name.");
    account.label = label;
    if (COLORS.includes(color)) account.color = color;
    account.note = String(note || "").trim().slice(0, 80);
    await store(state);
  });
  await decorate();
}

async function reorder({ service, ids }) {
  await locked(async () => {
    const state = await load();
    const rank = (a) => (a.service === service && ids.includes(a.id) ? ids.indexOf(a.id) : Infinity);
    const own = state.accounts.filter((a) => a.service === service).sort((a, b) => rank(a) - rank(b) || 0);
    state.accounts = state.accounts.map((a) => (a.service === service ? own.shift() : a));
    await store(state);
  });
  await updateMenu();
}

// Points a saved account at the login that is open right now, e.g. after signing in again.
async function relink({ id }) {
  const account = (await locked(load)).accounts.find((a) => a.id === id);
  const service = getService(account.service);
  const who = await identify(service);
  await locked(async () => {
    const state = await load();
    const key = await requireUnlocked(state);
    const target = state.accounts.find((a) => a.id === id);
    const cookies = await readCookies(service);
    const sig = await signature(service, cookies);
    if (!sig || who.status === "signed-out") throw new UserError(`You are not signed in to ${service.name}.`);
    const owner = findAccount(state, service, sig, who);
    if (owner && owner.id !== id) throw new UserError(`The open login is already saved as ${owner.label}.`);
    if (target.identity && who.identity && target.identity !== who.identity) {
      throw new UserError(`The open login is a different account than ${target.label}.`);
    }
    await capture(target, cookies, sig, who, key);
    await store(state);
  });
  await decorate();
}

async function remove({ id }) {
  await locked(async () => {
    const state = await load();
    state.accounts = state.accounts.filter((a) => a.id !== id);
    await store(state);
    await chrome.alarms.clear(`reset:session:${id}`);
    await chrome.alarms.clear(`reset:week:${id}`);
  });
  await decorate();
}

// ---------- passphrase ----------
function checkPassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 8) {
    throw new UserError("Use at least 8 characters.");
  }
}

const setPassphrase = ({ passphrase }) =>
  locked(async () => {
    checkPassphrase(passphrase);
    const state = await load();
    const oldKey = await requireUnlocked(state);
    const salt = newSalt();
    const key = await deriveKey(passphrase, salt);
    for (const a of state.accounts) await putCookies(a, await takeCookies(a, oldKey), key);
    state.vault = { salt, check: await seal(key, "ok") };
    await store(state);
    await chrome.storage.session.set({ [KEY_KEY]: await exportKey(key) });
  });

const removePassphrase = () =>
  locked(async () => {
    const state = await load();
    const key = await requireUnlocked(state);
    for (const a of state.accounts) await putCookies(a, await takeCookies(a, key), null);
    state.vault = null;
    await store(state);
    await chrome.storage.session.remove(KEY_KEY);
  });

async function unlock({ passphrase }) {
  const state = await locked(load);
  const key = await deriveKey(String(passphrase), state.vault.salt);
  try {
    await open(key, state.vault.check);
  } catch {
    throw new UserError("That passphrase is not right.");
  }
  await chrome.storage.session.set({ [KEY_KEY]: await exportKey(key) });
}

const lock = () => chrome.storage.session.remove(KEY_KEY);

// ---------- backup ----------
const exportBackup = ({ passphrase }) =>
  locked(async () => {
    checkPassphrase(passphrase);
    const state = await load();
    const key = await requireUnlocked(state);
    const accounts = [];
    for (const { sealed, ...a } of state.accounts) {
      accounts.push({ ...a, cookies: await takeCookies({ ...a, sealed }, key) });
    }
    const salt = newSalt();
    return { format: BACKUP_FORMAT, v: 1, salt, ...(await seal(await deriveKey(passphrase, salt), accounts)) };
  });

function cleanImport(raw) {
  const service = getService(raw?.service);
  if (!service || typeof raw.label !== "string" || !Array.isArray(raw.cookies)) return null;
  const inService = (domain) => {
    const host = String(domain || "").replace(/^\./, "");
    return service.domains.some((d) => host === d || host.endsWith(`.${d}`));
  };
  const text = (v) => (typeof v === "string" ? v.slice(0, 200) : null);
  return {
    id: text(raw.id) || crypto.randomUUID(),
    service: service.id,
    label: raw.label.slice(0, 40) || service.name,
    color: COLORS.includes(raw.color) ? raw.color : COLORS[0],
    identity: text(raw.identity),
    email: text(raw.email),
    plan: text(raw.plan),
    note: typeof raw.note === "string" ? raw.note.slice(0, 80) : "",
    savedAt: Number(raw.savedAt) || Date.now(),
    lastUsedAt: Number(raw.lastUsedAt) || null,
    refreshedAt: Number(raw.refreshedAt) || 0,
    tabUrl: typeof raw.tabUrl === "string" && raw.tabUrl.startsWith(new URL(service.home).origin + "/") ? raw.tabUrl : undefined,
    cookies: raw.cookies.filter((c) => typeof c?.name === "string" && typeof c.value === "string" && inService(c.domain)),
  };
}

const importBackup = ({ passphrase, backup }) =>
  locked(async () => {
    if (backup?.format !== BACKUP_FORMAT) throw new UserError("This file is not a SwitchBuddy backup.");
    const state = await load();
    const key = await requireUnlocked(state);
    let list;
    try {
      list = await open(await deriveKey(String(passphrase), backup.salt), backup);
    } catch {
      throw new UserError("That passphrase does not open this backup.");
    }
    const result = { added: 0, updated: 0, skipped: 0 };
    for (const raw of list) {
      const item = cleanImport(raw);
      const sig = item && (await signature(getService(item.service), item.cookies));
      if (!sig) {
        result.skipped++;
        continue;
      }
      const index = state.accounts.findIndex(
        (a) => a.id === item.id || (a.service === item.service && item.identity && a.identity === item.identity)
      );
      // Never replace a login with an older one.
      if (index >= 0 && (state.accounts[index].refreshedAt || 0) >= item.refreshedAt) {
        result.skipped++;
        continue;
      }
      const { cookies, ...account } = item;
      account.signature = sig;
      await putCookies(account, cookies, key);
      if (index >= 0) {
        state.accounts[index] = account;
        result.updated++;
      } else {
        state.accounts.push(account);
        result.added++;
      }
    }
    await store(state);
    return result;
  });

const OPS = {
  overview, sync, save, switchTo, startNew, edit, reorder, relink, remove, copyChat, setSettings,
  setPassphrase, removePassphrase, unlock, lock, exportBackup, importBackup,
};

export async function handle({ op, args }) {
  try {
    const value = await OPS[op](args || {});
    return { ok: true, value };
  } catch (e) {
    if (!(e instanceof UserError)) console.error(op, e);
    return { ok: false, error: e.message, code: e.code || null };
  }
}

// Messages come from the popup, so each one counts as use and delays the automatic lock.
export async function handleFromPopup(message) {
  const result = await handle(message);
  await postponeAutolock();
  return result;
}
