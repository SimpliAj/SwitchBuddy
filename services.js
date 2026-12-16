async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, credentials: "include", signal: AbortSignal.timeout(6000) });
  const isJson = (res.headers.get("content-type") || "").includes("json");
  // A 401/403 with a JSON body is the service talking; an HTML one is a bot check.
  if ((res.status === 401 || res.status === 403) && isJson) return { signedOut: true };
  if (!res.ok || !isJson) throw new Error(`${url} answered ${res.status}`);
  return { data: await res.json() };
}

const PLANS = [["max", "Max"], ["raven", "Team"], ["team", "Team"], ["enterprise", "Enterprise"], ["pro", "Pro"]];

function claudePlan(org) {
  const text = [...(org.capabilities || []), org.raven_type || ""].join(" ").toLowerCase();
  const hit = PLANS.find(([key]) => text.includes(key));
  return hit ? hit[1] : null;
}

function bucket(b) {
  if (!b || typeof b.utilization !== "number") return null;
  return { percent: Math.max(0, Math.round(b.utilization)), resetsAt: b.resets_at || null };
}

async function identifyClaude() {
  const orgsRes = await getJson("https://claude.ai/api/organizations");
  if (orgsRes.signedOut) return { status: "signed-out" };
  const orgs = Array.isArray(orgsRes.data) ? orgsRes.data : [];
  const lastActive = await chrome.cookies.get({ url: "https://claude.ai/", name: "lastActiveOrg" });
  const org =
    orgs.find((o) => o.uuid === lastActive?.value) ||
    orgs.find((o) => (o.capabilities || []).includes("chat")) ||
    orgs[0];

  const [account, usage] = await Promise.all([
    getJson("https://claude.ai/api/account").catch(() => null),
    org ? getJson(`https://claude.ai/api/organizations/${org.uuid}/usage`).catch(() => null) : null,
  ]);
  const email = account?.data?.email_address || null;
  return {
    status: "ok",
    // Team members share an organization, so only the person identifies a login.
    identity: account?.data?.uuid || email,
    email,
    name: account?.data?.full_name || org?.name || null,
    plan: org ? claudePlan(org) : null,
    usage: usage?.data
      ? { session: bucket(usage.data.five_hour), week: bucket(usage.data.seven_day), at: Date.now() }
      : null,
  };
}

// Returns the visible branch of a chat as Markdown.
export async function fetchClaudeChat(id) {
  const orgs = (await getJson("https://claude.ai/api/organizations")).data || [];
  const lastActive = await chrome.cookies.get({ url: "https://claude.ai/", name: "lastActiveOrg" });
  const order = orgs.map((o) => o.uuid).sort((a, b) => (b === lastActive?.value) - (a === lastActive?.value));
  for (const org of order) {
    const url = `https://claude.ai/api/organizations/${org}/chat_conversations/${id}?tree=True&rendering_mode=messages`;
    const chat = (await getJson(url).catch(() => null))?.data;
    if (chat?.chat_messages) return { title: chat.name || "Claude chat", ...chatToMarkdown(chat) };
  }
  return null;
}

function chatToMarkdown(chat) {
  const byId = new Map(chat.chat_messages.map((m) => [m.uuid, m]));
  let branch = [];
  for (let m = byId.get(chat.current_leaf_message_uuid); m; m = byId.get(m.parent_message_uuid)) {
    branch.unshift(m);
    byId.delete(m.uuid);
  }
  if (!branch.length) branch = chat.chat_messages;
  const parts = branch.map((m) => {
    const text = (m.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n\n") || m.text || "";
    const files = [...(m.attachments || []), ...(m.files || [])].map((f) => `[File: ${f.file_name || "unnamed"}]`);
    return `## ${m.sender === "human" ? "Me" : "Claude"}\n\n${[text, ...files].filter(Boolean).join("\n\n")}`;
  });
  return { count: branch.length, text: `# ${chat.name || "Claude chat"}\n\n${parts.join("\n\n")}\n` };
}

// ChatGPT only reports usage for Codex. Limits of normal chats are not available anywhere.
async function codexUsage(session) {
  // The token is used for this one request and never stored.
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  if (session.account?.id) headers["ChatGPT-Account-Id"] = session.account.id;
  const { data } = await getJson("https://chatgpt.com/backend-api/wham/usage", headers);
  const usage = { session: null, week: null, at: Date.now() };
  for (const w of [data?.rate_limit?.primary_window, data?.rate_limit?.secondary_window]) {
    if (typeof w?.used_percent !== "number") continue;
    const short = w.limit_window_seconds <= 86400;
    usage[short ? "session" : "week"] = {
      name: short ? `Codex ${Math.round(w.limit_window_seconds / 3600)} h` : w.limit_window_seconds > 8 * 86400 ? "Codex month" : "Codex week",
      percent: Math.max(0, Math.round(w.used_percent)),
      resetsAt: w.reset_at ? new Date(w.reset_at * 1000).toISOString() : null,
    };
  }
  const plan = typeof data?.plan_type === "string" ? data.plan_type.slice(0, 20) : "";
  return { plan: plan && plan[0].toUpperCase() + plan.slice(1), usage: usage.session || usage.week ? usage : null };
}

async function identifyChatGpt() {
  const { who, session } = await nextAuthSession("https://chatgpt.com/api/auth/session");
  if (who.status !== "ok" || !session.accessToken) return who;
  return { ...who, ...(await codexUsage(session).catch(() => null)) };
}

// ChatGPT and Perplexity both expose the NextAuth session endpoint.
async function nextAuthSession(url) {
  const res = await getJson(url);
  const user = res.data?.user;
  if (res.signedOut || !user) return { who: { status: "signed-out" } };
  const who = { status: "ok", identity: user.id || user.email || null, email: user.email || null, name: user.name || null };
  return { who, session: res.data };
}

const nextAuthCookie = (name) => /^__Secure-next-auth\.session-token(\.\d+)?$/.test(name);

export const SERVICES = [
  {
    id: "claude",
    name: "Claude",
    home: "https://claude.ai/",
    login: "https://claude.ai/login",
    domains: ["claude.ai"],
    origins: ["https://claude.ai/*", "https://*.claude.ai/*"],
    tabs: ["https://claude.ai/*"],
    isSession: (name) => name === "sessionKey",
    hasUsage: true,
    identify: identifyClaude,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    home: "https://chatgpt.com/",
    login: "https://chatgpt.com/auth/login",
    domains: ["chatgpt.com", "auth.openai.com"],
    origins: ["https://chatgpt.com/*", "https://*.chatgpt.com/*", "https://auth.openai.com/*"],
    tabs: ["https://chatgpt.com/*"],
    isSession: nextAuthCookie,
    hasUsage: true,
    identify: identifyChatGpt,
  },
  {
    id: "perplexity",
    name: "Perplexity",
    beta: true,
    home: "https://www.perplexity.ai/",
    login: "https://www.perplexity.ai/",
    domains: ["perplexity.ai"],
    origins: ["https://perplexity.ai/*", "https://*.perplexity.ai/*"],
    tabs: ["https://www.perplexity.ai/*"],
    isSession: nextAuthCookie,
    identify: async () => (await nextAuthSession("https://www.perplexity.ai/api/auth/session")).who,
  },
  {
    id: "grok",
    name: "Grok",
    beta: true,
    home: "https://grok.com/",
    login: "https://accounts.x.ai/sign-in?redirect=grok-com",
    domains: ["grok.com", "accounts.x.ai"],
    origins: ["https://grok.com/*", "https://*.grok.com/*", "https://accounts.x.ai/*"],
    tabs: ["https://grok.com/*"],
    isSession: (name) => name === "sso",
  },
  {
    id: "mistral",
    name: "Mistral",
    beta: true,
    home: "https://chat.mistral.ai/chat",
    login: "https://chat.mistral.ai/",
    domains: ["mistral.ai"],
    origins: ["https://mistral.ai/*", "https://*.mistral.ai/*"],
    tabs: ["https://chat.mistral.ai/*"],
    isSession: (name) => name.startsWith("ory_session_"),
  },
];

export const getService = (id) => SERVICES.find((s) => s.id === id);
