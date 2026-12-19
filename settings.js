import { getService } from "./services.js";
import { $, call, el } from "./ui.js";

let view;
let reload;

function say(id, message, kind = "") {
  $(id).textContent = message;
  $(id).className = `message ${kind}`;
}

async function attempt(messageId, fn) {
  try {
    say(messageId, (await fn()) || "");
  } catch (e) {
    say(messageId, e.message, "error");
  }
  await reload();
}

const setSwitch = (node, on) => node.setAttribute("aria-checked", String(on));

export function renderSettings(next) {
  view = next;
  $("serviceRows").replaceChildren(...view.services.map((s) => {
    const button = el("button", { className: "switch", role: "switch", "aria-label": s.name, onclick: () => toggleService(s) });
    setSwitch(button, s.enabled);
    return el("div", { className: "row" }, el("span", {}, s.name, s.beta ? el("small", {}, "Beta: switching is new here") : null), s.id === "claude" ? el("span", { className: "hint" }, "Always on") : button);
  }));
  setSwitch($("notify"), view.settings.notify && view.canNotify);
  setSwitch($("background"), view.settings.background);
  setSwitch($("hideEmail"), view.settings.hideEmail);
  setSwitch($("whatsNew"), view.settings.whatsNew);
  $("autolock").value = String(view.settings.autolock);

  $("vaultHint").textContent = view.hasPassphrase
    ? "Your saved logins are encrypted. You enter the passphrase once after each Chrome start."
    : "Without a passphrase, saved logins sit unencrypted in your Chrome profile. If you forget it, you have to sign in to every account again.";
  $("vaultPass").placeholder = view.hasPassphrase ? "New passphrase" : "At least 8 characters";
  $("vaultSave").textContent = view.hasPassphrase ? "Change" : "Set passphrase";
  for (const id of ["vaultRemove", "lock", "autolockRow"]) $(id).hidden = !view.hasPassphrase;
}

// permissions.request must run directly in the click, otherwise Chrome refuses to show the prompt.
async function toggleService(service) {
  const { origins } = getService(service.id);
  await (service.enabled ? chrome.permissions.remove({ origins }) : chrome.permissions.request({ origins }));
  await reload();
}

export function initSettings(reloadPage) {
  reload = reloadPage;

  $("notify").addEventListener("click", async () => {
    const on = !(view.settings.notify && view.canNotify);
    // Saved first, because Chrome can close the popup while it asks for permission.
    const saved = call("setSettings", { notify: on });
    if (on) await chrome.permissions.request({ permissions: ["notifications"] });
    await saved;
    await reload();
  });
  $("background").addEventListener("click", async () => {
    await call("setSettings", { background: !view.settings.background });
    await reload();
  });
  $("hideEmail").addEventListener("click", async () => {
    await call("setSettings", { hideEmail: !view.settings.hideEmail });
    await reload();
  });
  $("whatsNew").addEventListener("click", async () => {
    await call("setSettings", { whatsNew: !view.settings.whatsNew });
    await reload();
  });
  $("autolock").addEventListener("change", async () => {
    await call("setSettings", { autolock: Number($("autolock").value) });
    await reload();
  });

  $("vaultForm").addEventListener("submit", (e) => {
    e.preventDefault();
    attempt("vaultMessage", async () => {
      const passphrase = $("vaultPass").value;
      if (passphrase !== $("vaultRepeat").value) throw new Error("The two passphrases are different.");
      await call("setPassphrase", { passphrase });
      $("vaultForm").reset();
      return "Passphrase saved.";
    });
  });
  $("lock").addEventListener("click", async () => {
    await call("lock");
    await reload();
  });
  $("vaultRemove").addEventListener("click", () =>
    attempt("vaultMessage", async () => {
      await call("removePassphrase");
      return "Passphrase removed. Saved logins are no longer encrypted.";
    }));

  $("backupForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.submitter?.value === "import") {
      // The file dialog can close a popup, so restoring happens in a tab.
      if (!document.body.classList.contains("in-tab")) return chrome.runtime.openOptionsPage();
      return $("backupFile").click();
    }
    attempt("backupMessage", async () => {
      const backup = await call("exportBackup", { passphrase: $("backupPass").value });
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
      el("a", { href: url, download: `switchbuddy-backup-${new Date().toISOString().slice(0, 10)}.json` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      $("backupForm").reset();
      return "Backup saved.";
    });
  });
  $("backupFile").addEventListener("change", () =>
    attempt("backupMessage", async () => {
      const [file] = $("backupFile").files;
      if (!file) return;
      let backup;
      try {
        backup = JSON.parse(await file.text());
      } catch {
        throw new Error("This file is not a SwitchBuddy backup.");
      } finally {
        $("backupFile").value = "";
      }
      const r = await call("importBackup", { passphrase: $("backupPass").value, backup });
      $("backupForm").reset();
      return `${r.added} added, ${r.updated} updated, ${r.skipped} skipped because they were older or unusable.`;
    }));

  // Firefox has its own shortcut page and does not let extensions open chrome:// pages.
  $("shortcuts").addEventListener("click", () => (chrome.commands?.openShortcutSettings ? chrome.commands.openShortcutSettings() : chrome.tabs.create({ url: "chrome://extensions/shortcuts" })));
}
