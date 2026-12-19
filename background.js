import { handleFromPopup, onAlarm, setUpPolling, showsWhatsNew, switchFromOutside, updateBadges, updateMenu } from "./core.js";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  handleFromPopup(message).then(sendResponse);
  return true;
});

chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  // Without the tabs permission, url is only filled in for services the user enabled.
  if (change.status === "complete" && tab.url) updateBadges();
});

chrome.alarms.onAlarm.addListener((alarm) => onAlarm(alarm.name));
chrome.contextMenus.onClicked.addListener(({ menuItemId }) => {
  if (String(menuItemId).startsWith("switch:")) switchFromOutside(menuItemId.slice(7));
});

// chrome.notifications only exists once the user has allowed it.
let notificationsBound = false;
function bindNotifications() {
  if (notificationsBound || !chrome.notifications) return;
  notificationsBound = true;
  chrome.notifications.onButtonClicked.addListener((id) => {
    chrome.notifications.clear(id);
    switchFromOutside(id.replace("reset:", ""));
  });
  chrome.notifications.onClicked.addListener((id) => chrome.notifications.clear(id));
}
bindNotifications();

chrome.permissions.onAdded.addListener(() => { bindNotifications(); updateMenu(); });
chrome.permissions.onRemoved.addListener(() => updateMenu());
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  updateMenu();
  const { version } = chrome.runtime.getManifest();
  // Reloading an unpacked copy also counts as an update, with the same version.
  if (reason === "update" && previousVersion !== version && (await showsWhatsNew())) {
    chrome.tabs.create({ url: `https://switchbuddy.simpliaj.xyz/updated/?v=${version}` });
  }
});
chrome.runtime.onStartup.addListener(() => updateMenu());
setUpPolling();
