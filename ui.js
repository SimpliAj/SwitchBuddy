export const $ = (id) => document.getElementById(id);

export async function call(op, args) {
  const res = await chrome.runtime.sendMessage({ op, args });
  if (res.ok) return res.value;
  throw Object.assign(new Error(res.error), { code: res.code });
}

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "style") for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

export function initials(label) {
  const words = label.match(/[\p{L}\p{N}]+/gu) || [label.trim()];
  return (words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...words[0]].slice(0, 2).join("")).toUpperCase();
}

export const hasReset = (bucket) => Boolean(bucket.resetsAt) && new Date(bucket.resetsAt) <= Date.now();
export const level = (percent) => (percent >= 95 ? "full" : percent >= 80 ? "warn" : "");
