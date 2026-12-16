# Privacy Policy – Claude Account Switcher

Last updated: December 16, 2026

This privacy policy applies to the browser extension **Claude Account Switcher** ("the extension"). The extension is an unofficial, independently developed tool and is not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI, Perplexity, xAI or Mistral AI.

## 1. Data Controller

SimpliAj
Contact: [hello@simpliaj.xyz]

## 2. Purpose of the Extension

The extension lets you save multiple login sessions for claude.ai, and for other AI services you turn on yourself, locally in your browser and switch between them with one click, without having to manually log out and back in each time. This is the extension's single purpose.

## 3. What Data Is Processed

The extension processes only the following data:

- **Cookies for `claude.ai`**, and, only if you turn the service on in the settings, for ChatGPT (`chatgpt.com`, `auth.openai.com`), Perplexity (`perplexity.ai`), Grok (`grok.com`, `accounts.x.ai`) and Mistral (`mistral.ai`): name, value, domain, path, expiration date, and the `Secure`, `HttpOnly`, and `SameSite` flags. These cookies contain the login session of your account.
- **Labels you assign**: freely chosen text you enter when saving an account (e.g. "Work", "Personal") to tell saved logins apart.
- **Account details from the service itself**: account ID, email address, name, plan and, for Claude and ChatGPT (Codex), usage percentages. They are used to recognize which saved account is signed in and to show its usage. Usage percentages are kept for seven days for the chart.
- **Notes** you add to an account.
- **The open Claude chat**, only when you click "Copy open chat". It is copied to your clipboard and not stored.
- **The address of the last open tab** of a service when you switch away from an account, so switching back returns you to the same page.
- **Timestamps** of when an account was saved, used and refreshed.

The extension does not collect plaintext passwords, payment data, health data, location data, or browsing history. It does not read or monitor content on any website other than the services you have turned on.

## 4. How and Where Data Is Stored

All data is stored **locally in your browser only**, using the `chrome.storage.local` API. There is no backend server and no cloud sync operated by the extension. Your data never leaves your device and is never transmitted to the developer or to any third party.

One exception: when you open the popup, save an account or switch, and every 30 minutes for Claude and ChatGPT unless you turn off "Keep usage up to date", the extension asks the service you are signed in to who you are and, for Claude and ChatGPT, how much of your usage limit is used. For ChatGPT this uses the access token of your session for that one request; the token is not stored. These requests use your existing browser session and go directly to the service itself (for example `claude.ai`), never to a server operated by the developer.

If you save a backup, the file is encrypted with a passphrase you choose and stored wherever you save it. The extension does not upload it.

## 5. Retention and Deletion

Saved accounts remain stored until you manually delete them within the extension or uninstall the extension. Uninstalling the extension also removes its local storage, per Chrome's standard behavior.

## 6. Sharing With Third Parties

Your data is never sold, shared, or transferred to any third party. It is used exclusively for the purpose described in Section 2, not for advertising, credit checks or any unrelated purpose. The use of data complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.

## 7. Security Notice

`chrome.storage.local` does not encrypt its contents. Unless you set a passphrase in the settings, saved cookie values are stored **unencrypted** on your device. With a passphrase they are encrypted (AES-256-GCM); account names, notes, email addresses, usage and the last tab address stay readable. Since the cookies grant access to your accounts, only use this extension on devices you trust, and delete saved accounts you no longer need.

## 8. Your Rights / Controls

You can at any time:
- delete individual saved accounts with Edit, then Delete, in the extension's popup,
- remove all stored data by uninstalling the extension,
- clear the extension's local storage manually via `chrome://extensions` → the extension's details → storage.

## 9. Changes to This Policy

This privacy policy may be updated as the extension changes. The current version is always available at the URL listed in the Chrome Web Store listing.

## 10. Contact

For questions about this privacy policy: [hello@simpliaj.xyz]
