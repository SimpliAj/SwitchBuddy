import { el } from "./ui.js";

const dayKey = (date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

function lastSevenDays() {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - 6 + i);
    return d;
  });
}

function chart(account) {
  const peaks = new Map();
  for (const h of account.history) {
    const percent = h.session ?? h.week;
    if (percent === null) continue;
    const key = dayKey(new Date(h.at));
    peaks.set(key, Math.max(peaks.get(key) ?? 0, percent));
  }
  const today = peaks.get(dayKey(new Date()));
  const rest = today === undefined ? "" : `Today: ${today}%`;
  const readout = el("output", {}, rest);
  const days = lastSevenDays().map((date) => {
    const peak = peaks.get(dayKey(date));
    const name = date.toLocaleDateString("en", { weekday: "long" });
    const text = peak === undefined ? `${name}: no data` : `${name}: ${peak}%`;
    const show = () => { readout.textContent = text; };
    return el("div", { className: "day", tabIndex: 0, role: "img", "aria-label": text, onmouseenter: show, onfocus: show },
      el("div", { className: "plot" }, peak === undefined ? null : el("i", { style: { height: `${Math.min(100, peak)}%` } })),
      date.toLocaleDateString("en", { weekday: "short" }));
  });
  return el("section", { className: "usage" },
    el("div", { className: "usage-head" }, el("strong", {}, account.label), readout),
    el("div", { className: "days", onmouseleave: () => { readout.textContent = rest; } }, ...days));
}

export function renderUsage(root, view) {
  const service = view.services.find((s) => s.id === view.service);
  const accounts = service.hasUsage ? view.accounts.filter((a) => a.history?.length) : [];
  const intro = !service.hasUsage
    ? `${service.name} does not share usage data.`
    : accounts.length
      ? `Highest ${service.id === "claude" ? "session" : "Codex"} usage per day. An account is only measured while it is active.`
      : `Your usage of the last seven days appears here once a ${service.name} account is saved and active.`;
  root.replaceChildren(el("p", { className: "intro" }, intro), ...accounts.map(chart));
}
