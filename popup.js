import { COLORS } from "./colors.js";
import { initSettings, renderSettings } from "./settings.js";
import { renderUsage } from "./usage.js";
import { $, call, el, hasReset, initials, level } from "./ui.js";

const ICONS = {
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6",
  edit: "M4 20h4L19 9l-4-4L4 16z",
};

let view = null;        // last overview from the background
let who = null;         // who the service says is signed in
let checking = false;   // lookup running
let busy = false;       // switch running
let editing = null;     // id of the account being edited
let round = 0;          // drops answers that arrive after the user moved on
let dragged = null;     // id of the account being dragged

function icon(name, title, onclick, extra = "") {
  const button = el("button", { type: "button", className: `icon ${extra}`, title, "aria-label": title, onclick });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  button.append(svg);
  return button;
}

function notice(message, ...buttons) {
  $("notice").hidden = !message;
  $("notice").replaceChildren(message || "", buttons.length ? el("div", { className: "buttons" }, ...buttons) : "");
}

// ---------- wording ----------
const shown = (email) => (view.settings.hideEmail ? null : email);

function resetText(bucket) {
  if (hasReset(bucket)) return "Has reset";
  if (!bucket.resetsAt) return "";
  const at = new Date(bucket.resetsAt);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at - Date.now() < 20 * 3600e3 ? `Resets ${time}` : `Resets ${at.toLocaleDateString("en", { weekday: "short" })} ${time}`;
}

function ago(ts) {
  const minutes = Math.round((Date.now() - ts) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

// ---------- tiles ----------
const SVG = "http://www.w3.org/2000/svg";
const percentOf = (bucket) => (!bucket ? null : hasReset(bucket) ? 0 : bucket.percent);

function ring(radius, percent, kind) {
  const length = 2 * Math.PI * radius;
  return [["rail", length], [`value ${kind} ${level(percent)}`, (length * Math.min(100, percent)) / 100]].map(([name, dash]) => {
    const circle = document.createElementNS(SVG, "circle");
    circle.setAttribute("class", name);
    circle.setAttribute("cx", 50);
    circle.setAttribute("cy", 50);
    circle.setAttribute("r", radius);
    circle.setAttribute("stroke-dasharray", `${dash} ${length}`);
    // A round line end would draw a dot at 0%.
    if (!dash) circle.setAttribute("visibility", "hidden");
    return circle;
  });
}

// Outer ring: session. Inner ring: week. Without usage data the rings stay empty and show the initials.
function dial(a) {
  const session = percentOf(a.usage?.session);
  const week = percentOf(a.usage?.week);
  const empty = a.expired || (session === null && week === null);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("aria-hidden", "true");
  if (empty) {
    svg.append(...ring(45, 0, "session"));
    return el("span", { className: "dial", "aria-hidden": "true" }, svg, el("span", { className: "initials", style: { "--c": a.color } }, initials(a.label)));
  }
  svg.append(...ring(45, session ?? 0, "session"), ...ring(34, week ?? 0, "week"));
  return el("span", { className: "dial" }, svg, el("b", {}, `${session ?? week}%`));
}

function tileLine(a) {
  if (a.expired) return "Login expired";
  const on = a.id === view.currentId;
  const { session, week } = a.usage || {};
  if (percentOf(session) >= 95) return resetText(session);
  if (percentOf(week) >= 95) return `Week ${resetText(week).toLowerCase()}`;
  if (on) return "Active";
  if (percentOf(week) >= 80) return "Week almost used up";
  return a.note || a.plan || shown(a.email) || "Saved login";
}

function tile(a, index) {
  const on = a.id === view.currentId;
  const node = el("div", {
    className: `tile${on ? " on" : ""}${a.expired ? " expired" : ""}`, draggable: true,
    onmouseenter: () => renderDetails(a), onmouseleave: () => renderDetails(),
    ondragstart: (e) => { dragged = a.id; e.dataTransfer.effectAllowed = "move"; node.classList.add("dragging"); },
    ondragend: () => { dragged = null; node.classList.remove("dragging"); },
    ondragover: (e) => { if (dragged && dragged !== a.id) { e.preventDefault(); node.classList.add("over"); } },
    ondragleave: () => node.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); move(dragged, index); },
  },
    el("button", {
      type: "button", className: "pick", "aria-current": String(on), disabled: busy,
      title: on ? "This account is active" : `Switch to ${a.label}${index < 9 ? ` (press ${index + 1})` : ""}`,
      onclick: () => { if (!on) switchTo(a.id); },
      onfocus: () => renderDetails(a), onblur: () => renderDetails(),
      onkeydown: async (e) => {
        const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
        if (!e.altKey || !step) return;
        e.preventDefault();
        await move(a.id, index + step);
        document.querySelectorAll(".pick")[view.accounts.findIndex((x) => x.id === a.id)]?.focus();
      },
    }, dial(a), el("strong", {}, a.label), el("span", { className: "line" }, tileLine(a))),
    index < 9 ? el("kbd", { "aria-hidden": "true" }, String(index + 1)) : null,
    icon("edit", `Edit ${a.label}`, () => openEditor(a.id)));
  return node;
}

// Puts an account at the given place.
async function move(id, place) {
  const ids = view.accounts.map((a) => a.id);
  if (!ids.includes(id) || place < 0 || place >= ids.length) return;
  ids.splice(ids.indexOf(id), 1);
  ids.splice(place, 0, id);
  await call("reorder", { service: view.service, ids });
  await reload();
}

// The wide tile on top when the open login belongs to no saved account.
function openLogin() {
  const service = view.services.find((s) => s.id === view.service).name;
  const wide = (title, text, ...more) => el("section", { className: "wide" }, el("strong", {}, title), el("p", {}, text), ...more);
  if (!view.signedIn) {
    return wide(`Not signed in to ${service}`,
      view.accounts.length ? "Pick an account, or sign in on the site with another one." : `Sign in to ${service}, then open this popup to save the login.`);
  }
  if (checking) return wide("Checking your login", `Asking ${service} who is signed in.`);
  const name = el("input", { type: "text", id: "newName", "aria-label": "Account name", placeholder: "Name, e.g. Work", maxLength: 40, value: (who?.name || shown(who?.email) || "").slice(0, 40) });
  return wide("This login is not saved yet", shown(who?.email) ? `Signed in as ${who.email}` : "Give it a name to keep it.",
    el("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await call("save", { service: view.service, label: name.value });
          notice("");
          await reload();
          sync();
        } catch (err) {
          notice(err.message);
        }
      },
    }, name, el("button", { className: "btn main" }, "Save")));
}

// ---------- details below the tiles ----------
function detailRow(name, kind, bucket) {
  if (!bucket) return null;
  const percent = percentOf(bucket);
  return el("div", { className: "detail" },
    el("i", { className: `${kind} ${level(percent)}` }), el("span", {}, name), el("b", {}, `${percent}%`), el("span", { className: "when" }, resetText(bucket)));
}

function noUsageText() {
  const service = view.services.find((s) => s.id === view.service);
  return service.hasUsage ? "No usage data yet." : `${service.name} does not share usage data.`;
}

// Shows the account under the pointer, otherwise the active one.
function renderDetails(pointed) {
  const a = pointed || view.accounts.find((x) => x.id === view.currentId);
  $("details").hidden = !a || Boolean(editing);
  if (!a) return;
  const on = a.id === view.currentId;
  const about = [a.note, shown(a.email), a.plan].filter(Boolean).join(", ") || a.label;
  $("details").replaceChildren(
    el("div", { className: "about" },
      el("span", { title: about }, about),
      on ? icon("refresh", "Refresh", () => sync(), checking ? "busy" : "") : el("span", { className: "age" }, a.usage ? ago(a.usage.at) : "")),
    ...(a.expired
      ? [el("p", {}, on ? "This login has expired. Sign in again on the site, then open this popup." : "This login has expired. Sign in to it again on the site.")]
      : a.usage
        ? [detailRow(a.usage.session?.name || "Session", "session", a.usage.session), detailRow(a.usage.week?.name || "Week", "week", a.usage.week)].filter(Boolean)
        : [el("p", { className: "hint" }, noUsageText())]),
  );
}

// ---------- editor ----------
function editor(a) {
  let color = a.color;
  const name = el("input", { type: "text", id: "editName", value: a.label, maxLength: 40 });
  const note = el("input", { type: "text", id: "editNote", value: a.note || "", maxLength: 80, placeholder: "Optional, e.g. billed until March" });
  const problem = el("p", { className: "error", role: "alert", hidden: true });
  const attempt = async (op, args) => {
    try {
      await call(op, args);
      editing = null;
      await reload();
    } catch (e) {
      problem.textContent = e.message;
      problem.hidden = false;
    }
  };
  const swatches = COLORS.map((c, i) =>
    el("button", {
      type: "button", "aria-label": `Color ${i + 1}`, "aria-pressed": String(c === color), style: { "--c": c },
      onclick: (e) => {
        color = c;
        for (const s of swatches) s.setAttribute("aria-pressed", String(s === e.currentTarget));
      },
    }));
  const del = el("button", {
    type: "button", className: "btn quiet",
    onclick: () => {
      if (del.dataset.sure) return attempt("remove", { id: a.id });
      del.dataset.sure = "1";
      del.textContent = "Delete for good?";
      del.classList.add("error");
    },
  }, "Delete");
  const close = () => { editing = null; render(); };
  return el("form", {
    className: "editor",
    onsubmit: (e) => { e.preventDefault(); attempt("edit", { id: a.id, label: name.value, note: note.value, color }); },
    onkeydown: (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } },
  },
    el("label", {}, "Name", name),
    el("label", {}, "Note", note),
    el("div", { className: "label" }, "Color on the toolbar icon", el("div", { className: "swatches", role: "group", "aria-label": "Color on the toolbar icon" }, ...swatches)),
    problem,
    el("div", { className: "buttons" },
      el("button", { className: "btn main" }, "Save"),
      el("button", { type: "button", className: "btn", onclick: close }, "Cancel"),
      a.id !== view.currentId && view.signedIn && !view.currentId
        ? el("button", { type: "button", className: "btn", onclick: () => attempt("relink", { id: a.id }) }, "Use the open login")
        : null,
      del));
}

// ---------- page ----------
const currentView = () => ["usage", "settings"].find((v) => location.hash === `#${v}`) || "accounts";
const TITLES = { accounts: "Your accounts", usage: "Usage", settings: "Settings" };

function render() {
  $("unlock").hidden = !view.locked;
  $("app").hidden = view.locked;
  if (view.locked) return $("passphrase").focus();

  const active = currentView();
  const home = active === "accounts";
  for (const name of Object.keys(TITLES)) $(`view-${name}`).hidden = name !== active;
  $("title").textContent = TITLES[active];
  $("app").classList.toggle("page", !home);
  $("back").hidden = home;
  $("logo").hidden = !home;
  $("toUsage").hidden = $("toSettings").hidden = !home;
  $("copy").hidden = !home || !view.canCopyChat;
  if (!home) $("details").hidden = true;
  if (active === "usage") return renderUsage($("view-usage"), view);
  if (active === "settings") return renderSettings(view);

  const services = view.services.filter((s) => s.enabled);
  $("services").hidden = services.length < 2;
  $("services").replaceChildren(...services.map((s) =>
    el("button", { type: "button", "aria-pressed": String(s.id === view.service), onclick: () => openService(s.id) }, s.name)));

  const many = view.accounts.length > 4;
  // With an even number of tiles there is no gap to fill, so the button becomes a slim row.
  const slim = many || view.accounts.length % 2 === 0;
  $("grid").classList.toggle("many", many);
  $("grid").replaceChildren(
    ...(view.currentId ? [] : [openLogin()]),
    ...view.accounts.map((a, i) => (editing === a.id ? editor(a) : tile(a, i))),
    ...(view.signedIn ? [el("button", { type: "button", id: "add", className: slim ? "slim" : "", disabled: busy, onclick: addAccount }, "Add account")] : []));
  renderDetails();
}

// ---------- actions ----------
async function reload(service = view?.service) {
  view = await call("overview", { service });
  render();
}

async function sync() {
  const mine = ++round;
  checking = true;
  if (!editing && currentView() === "accounts") render();
  const result = await call("sync", { service: view.service }).catch(() => ({ who: null }));
  if (mine !== round) return;
  who = result.who;
  checking = false;
  const fresh = await call("overview", { service: view.service });
  if (mine !== round) return;
  view = fresh;
  // Redrawing would throw away what is being typed.
  if (!editing) render();
}

async function openService(id) {
  round++;
  editing = null;
  who = null;
  notice("");
  await chrome.storage.local.set({ lastService: id });
  checking = true;
  await reload(id);
  sync();
}

function openEditor(id) {
  editing = id;
  render();
  $("editName").select();
  document.querySelector(".editor").scrollIntoView({ block: "nearest" });
}

async function copyChat() {
  try {
    const chat = await call("copyChat");
    await navigator.clipboard.writeText(chat.text);
    notice(`Copied ${chat.count} messages from "${chat.title}". Paste them into a new chat to continue there.`);
  } catch (e) {
    notice(e.message);
  }
}

function askAboutUnsaved(op, args, done) {
  notice("The login you are using now is not saved. If you continue, you will have to sign in to it again.",
    el("button", { type: "button", className: "btn main", onclick: () => { notice(""); $("newName")?.focus(); } }, "Save it first"),
    el("button", { type: "button", className: "btn", onclick: () => leaveLogin(op, { ...args, discard: true }, done) }, "Continue"));
}

async function leaveLogin(op, args, done) {
  round++;
  checking = false;
  editing = null;
  busy = true;
  render();
  try {
    await call(op, args);
    busy = false;
    who = null;
    notice(done || "");
    await reload();
    if (op === "switchTo") sync();
  } catch (e) {
    busy = false;
    await reload();
    if (e.code === "unsaved") askAboutUnsaved(op, args, done);
    else notice(e.message);
  }
}

const switchTo = (id) => leaveLogin("switchTo", { id });
const addAccount = () =>
  leaveLogin("startNew", { service: view.service }, "Sign in with the other account, then open this popup to save it.");

async function start() {
  document.body.classList.toggle("in-tab", new URLSearchParams(location.search).has("tab"));
  const { lastService } = await chrome.storage.local.get("lastService");
  // A switch from the right-click menu or a notification that needs an answer.
  const { pending } = await chrome.storage.session.get("pending");
  checking = true;
  await reload(lastService);
  if (view.locked) return;
  await sync();
  if (!pending) return;
  await chrome.storage.session.remove("pending");
  await chrome.action.setBadgeText({ text: "" });
  if (pending.code === "unsaved") askAboutUnsaved("switchTo", { id: pending.id });
  else if (pending.code === "locked") switchTo(pending.id);
  else notice(pending.error);
}

$("toUsage").addEventListener("click", () => { location.hash = "usage"; });
$("toSettings").addEventListener("click", () => { location.hash = "settings"; });
$("back").addEventListener("click", () => { location.hash = "accounts"; });
$("copy").addEventListener("click", copyChat);
window.addEventListener("hashchange", () => { editing = null; notice(""); reload(); });
$("unlock").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await call("unlock", { passphrase: $("passphrase").value });
    $("passphrase").value = "";
    $("unlockError").hidden = true;
    start();
  } catch (err) {
    $("unlockError").textContent = err.message;
    $("unlockError").hidden = false;
    $("passphrase").select();
  }
});
document.addEventListener("keydown", (e) => {
  if (!view || view.locked || busy || currentView() !== "accounts") return;
  if (e.ctrlKey || e.altKey || e.metaKey || e.target.matches("input")) return;
  const account = /^[1-9]$/.test(e.key) && view.accounts[e.key - 1];
  if (account && account.id !== view.currentId) switchTo(account.id);
});

initSettings(() => reload());
start();
