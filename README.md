<p align="center"><img src="icons/logo.svg" width="120" alt=""></p>
<h1 align="center">SwitchBuddy</h1>
<p align="center">Switch between your Claude and ChatGPT accounts with one click and see your usage. Perplexity, Grok and Mistral in beta.<br>Formerly Claude Account Switcher.</p>
<p align="center"><a href="https://chromewebstore.google.com/detail/claude-account-switcher/nipfdggnhjljnipjigkambojahmdjmpp"><b>Install from the Chrome Web Store</b></a> · <a href="https://addons.mozilla.org/firefox/addon/switchbuddy/"><b>Install from Firefox Add-ons</b></a> · <a href="https://switchbuddy.simpliaj.xyz"><b>Website</b></a><br>Works in Chrome, Firefox, Brave, Opera, Opera GX, Vivaldi and other Chromium browsers.</p>

![The popup with four accounts and their usage rings](docs/accounts.png)

## Features

- **Switch with one click or one key.** Open the popup with Alt+Shift+A and press the number on an account. You can also right-click the toolbar icon.
- **See the usage of every account.** The outer ring is the session, the inner ring is the week. A chart shows the last seven days.
- **Return to your last chat.** Each account reopens the page you last had open.
- **Keep your logins safe.** The extension warns you before it replaces a login you have not saved, and restores the old login if a switch fails.
- **Encrypt them if you like.** Set a passphrase, with an automatic lock. Backups are always encrypted.
- **Hide email addresses** when you share your screen.
- **Get a notification when a limit resets.** Optional, for limits that were at 80% or more.
- **Copy the open Claude chat as text** to continue it somewhere else.
- **Add names, notes and colors**, and drag accounts into your own order.

### Other services

Turn them on in the settings. Chrome asks for access only then.

| Service | Switching | Usage |
|---|---|---|
| Claude | Yes | Session and week |
| ChatGPT | Yes | Codex limits only. ChatGPT does not share the limits of normal chats. |
| Perplexity, Grok, Mistral | Beta | Not available |

## How to use it

1. Sign in to claude.ai, open the popup and save the login. For ChatGPT and the others, turn the service on in the settings first.
2. Click **Add account**. This clears the login in this browser only.
3. Sign in with the next account and save it too.

Do not use the site's own "Log out" for saved accounts. It can end the session on the server, and then the saved login stops working.

## Limits

- One account per service is active in a Chrome profile at a time.
- A service can end a session at any time. Sign in again, and the saved account is updated.
- Usage is measured while an account is active. For the others you see the last known numbers.
- Without a passphrase, saved logins are stored unencrypted in your Chrome profile.

## Privacy

Everything stays in your browser. There is no server and no tracking. The extension talks only to the services you use. Details are in [PRIVACY.md](PRIVACY.md).

| Permission | Why |
|---|---|
| `cookies` | Save and restore the login of the services you use |
| `storage` | Keep saved accounts on this computer |
| `alarms` | Update usage every 30 minutes, reset alerts, automatic lock |
| `contextMenus` | The right-click menu of the toolbar icon |
| Access to `claude.ai` | Switch accounts, reload open tabs, read usage |
| `notifications` (optional) | Reset alerts, only after you turn them on |
| Access to other services (optional) | The same as for Claude, only after you turn a service on |

## Install from source

1. Download this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder.

The code is plain JavaScript without dependencies or a build step.

| File | Content |
|---|---|
| `core.js` | Switching, saving, encryption, backup, alerts |
| `services.js` | What differs between the services |
| `popup.js`, `usage.js`, `settings.js` | The three pages of the popup |
| `vault.js` | Encryption with AES-256-GCM and PBKDF2 |

## License

MIT. This is an independent project. It is not affiliated with Anthropic, OpenAI, Perplexity, xAI or Mistral AI.
