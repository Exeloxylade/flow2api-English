# Flow Account Connector

## 1.4.0: zero page mutation & native RPC alignment

This version removes `page-captcha.js`, leaves zero global properties on the Flow page's `MAIN` world `window` (`__flowConnectorPageSession` removed), avoids full `documentElement.innerHTML` scraping, deduplicates per-tab status checks without polling non-Flow tabs or hammering idle connections, and aligns `batchexecute` RPCs with each tab's `/u/N/` `Im6cmf` endpoint, active project `source-path`, page locale `hl`, and Closure `_reqid` progression. It uses only the public CAPTCHA API already loaded by Flow and reports unavailable or rejected APIs honestly. Historical notes below describe earlier releases, not current behavior.

Keep the same loaded extension folder and click Reload, then refresh the Flow tabs once to remove old in-memory hooks. Pairings are preserved. Migrated folders are updated with a full backup. This is a one-time update step, not an action needed between account failures. Google may still reject automated requests; this change does not hide the connector or bypass verification.

## Background connection protection

The connector protects open Flow tabs from automatic unloading at startup and on its 30-second
reconnect alarm, before a generation request uses them. Its existing 20-second WebSocket
heartbeat follows Chrome's documented service-worker keepalive method. Alarm restoration also
replaces an unacknowledged connection after 65 seconds, including when its interval was delayed.
Neither action focuses, navigates or reloads a working studio.

`background-monitor.html` is an optional extension tab that may stay in the background. It
protects Flow tabs every 20 seconds and records a bounded list of aggregate counts locally:
saved/connected/ready studios, unloaded/frozen tabs and protection failures. It makes no Google
requests and stores no cookies, account addresses or pairing keys in its samples. The app's
Open Chromium action opens one monitor if there is none. Keep that monitor tab open while using
this protection. The popup also has an **Open background connection monitor** link. A frozen tab is reported rather than automatically reloaded during a job.

Keep the Flow app/service, Chromium and the PC running. This cannot keep a Google session
authenticated after Google expires or rejects it. A browser being open also cannot prevent
Windows sleep or a network outage. Chrome Memory Saver and Energy Saver remain separate
from extension worker and account-session state.

Reload the extension once, while idle, to activate changes to its background worker. Existing
pairings and Google logins remain in the same profile. The monitor page can protect currently
open tabs before that reload. Do not remove/reinstall the extension or clear the profile.

## 1.3.0: persistent pairing and automatic recovery

Overwrite the files in the same loaded extension folder, reload the extension once, and restart
the Flow2API service. Keep the extension installed: saved pairings and account bindings remain.
Chrome/Edge 120 or newer is required. Existing Flow tabs can stay open.

- The connector exchanges heartbeats every 20 seconds. With the updated managed service, missed
  replies trigger an automatic reconnect using the saved pairing. A restarted extension worker or
  local server restores saved accounts without another pairing code.
- Page session data stay in the matching tab's memory when Flow removes its bootstrap globals.
  Missing or expired data can refresh from that same studio without reopening the tab. Account
  identity checks remain mandatory; rejected authentication is not treated as ready.
- A known project address is preserved instead of being overwritten by the projects landing page.
- The app retries failed readiness checks in the background after transport reconnects.

Pairing persists until the extension's storage or server binding is removed. Google can still expire
its own login and require sign-in. A transport interruption alone should never require re-pairing.
The older server remains compatible, but heartbeat acknowledgments require restarting the updated app.

These keepalive and recovery rules follow Chrome's
[service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
and [WebSocket guidance](https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets).
Regression checks: `node --test browser-extension/test/*.test.cjs` from the repository
root. Server checks: `python -m unittest discover -s tests -p test_browser_bridge.py`.

Install this extension once in each Chrome or Edge profile you use for Google Flow.

The local Windows dashboard includes two independent managed Chromium profiles: **Flow 1** and **Flow 2**. Choose **Browser profile**, then **Open browser**, **Sign in**, or **Connect Google Flow**. Sign-ins and pairings already saved in each profile stay there. The server remembers the profile after a managed pairing and routes **Reconnect Google** to it. All ready accounts remain in the same generation pool; selecting a profile only controls browser actions. Keep both windows open while using their accounts. Existing external Chrome/Edge profiles remain independent; no cookies or connector pairing storage are copied into a managed profile.

1. Extract the connector ZIP into a permanent folder.
2. Open `edge://extensions` or `chrome://extensions`.
3. Enable Developer mode, choose Load unpacked, and select the folder containing manifest.json.
4. In Bang Story or Flow2API, click Connect Google Flow and copy the pairing code.
5. Open Google Flow yourself in this browser profile, sign in and enter the creative studio.
6. Click this extension, paste the code, and click Connect this account. Keep the popup open until verification completes.
7. Keep that signed-in Flow studio tab open. The account panel should show **Browser online**; credits are checked automatically when the connection comes online.

Updating from connector 1.0.x: replace its extracted files with connector 1.1.3, click Reload on the extension card, and reconnect each account once with a fresh code. The older connector only copies cookies and cannot provide the live browser transport.

Updating from connector 1.1.0 or 1.1.1: overwrite the files in the same extracted folder with 1.1.3, then click Reload on its extension card. Keep the same extension installed so its pairing key remains saved; no new pairing code is needed. Version 1.1.2 loads the standard Google CAPTCHA library when it is missing, waits for readiness, and bounds execution time. It does not replace CAPTCHA methods or bypass Google verification. If Google rejects execution, test generation directly in the same Flow studio tab.

For another account, use its own Chrome/Edge profile, install the extension in that profile, and generate a fresh pairing code. Reconnect requires the same account. Codes expire after 10 minutes and are consumed after one submission. Cancelling in the app invalidates the code.

This extension reads Google session cookies only when you click Connect. They are sent directly to a paired server on 127.0.0.1, never an external extension server. Session cookies grant account access: use only a local Flow2API installation you trust. The extension stores a local pairing key, account identity and tab ID, without storing cookies or passwords. Credit, project, CAPTCHA and generation requests execute inside that signed-in tab. Every request checks its account identity first. Closing the tab makes the account unavailable without opening another browser or disabling the account. Reopening the matching signed-in Flow tab restores the connection automatically, including after a server restart. If Google requires sign-in, sign in normally in that tab. A new pairing is needed after removing the extension or replacing its stored connection key.

Version 1.1.2 also supports Flow pages that enforce TrustedScriptURL: its named Trusted Types policy accepts only the Google enterprise.js loader with a validated site key, and the script inherits the current page nonce. It does not install a default policy or weaken CSP. Synchronous loader failures release timers and report a script-loading error.

Version 1.1.3 restores saved accounts independently, bounds identity checks on sleeping tabs, and prefers active Flow tabs when a saved tab is unavailable. A stale pairing cannot hold up another account.


CAPTCHA diagnostics (connector 1.1.4):
- `captcha_script_failed`: loading the Google library failed (including an existing page script's error event).
- `captcha_script_policy`: the page refused script creation or assignment. The connector preserves the page policy.
- `captcha_library_unavailable`: a page CAPTCHA loader exists but its public API did not appear within 15 seconds.
- `captcha_rejected`: the API was available but execution rejected or returned no token.

A connected account and a working credit balance do not prove CAPTCHA is available. Re-pairing does not repair page security restrictions or a rejected CAPTCHA. Select a separately configured CAPTCHA method in the dashboard if the paired page cannot supply it, or generate directly in Flow. No alternate method is guaranteed to be accepted by Google.


Connector 1.1.5 loads Google reCAPTCHA with `trustedtypes=true`. This enables Google's own narrow policy for its nested gstatic script. A TrustedScriptURL for the initial enterprise.js URL alone does not make that nested load compatible. No default policy is installed and page security is preserved. Reload the extension after updating its files; pairing is retained. This fixes a loader compatibility defect, but does not guarantee Google accepts a generated token.


Connector 1.1.6 aligns paired-tab CAPTCHA execution with the original Flow2API startup capture. Flow can save its own bound `enterprise.execute` function and then replace the public entry point. The connector captures that same bound function at document start, restores `Function.prototype.bind` immediately after capture, and does not change the public method or `Object.assign`.

After this update, reload the extension **and then reload your existing signed-in Flow tab once**. Keep the tab open until the studio loads. Pairing remains saved; no new browser/profile or account reconnection is required. A page loaded before the startup integration cannot retroactively supply the saved function. In that case the connector stops with `captcha_native_reload_required` instead of submitting a token from the known replaced method.

The backend logs `flow_saved_function` or `public_api` as a fixed execution-mode label, never the token. Reference image uploads now accept the server's `UPLOAD_IMAGE` CAPTCHA action. This integration is tested offline; Google's acceptance is not guaranteed by a non-empty token or a passing fixture.

## 1.2.0: auto-reconnect and one-key connect

- Saved accounts reconnect on their own about 2 seconds after the local server restarts (for example when the app is reopened), backing off to 30 seconds. No new pairing code is needed.
- **Alt+Shift+F** (or *Open & connect all saved accounts* in the popup) opens a Flow studio tab for every saved account that has none (`?authuser=<email>` for accounts signed in to this profile) and connects them all.
- The toolbar badge shows connected / saved accounts. The popup lists them and can forget an old one.
- Change the shortcut at edge://extensions/shortcuts or chrome://extensions/shortcuts.

Update: overwrite the files in the same folder, then click Reload on the extension card. Saved pairings stay.

## 1.2.1: sleeping tabs

- A paired Flow tab is kept awake (the browser may not discard it to save memory). If the browser already put a Flow tab to sleep, the connector reloads it and reconnects before running the request.

## 1.2.2: studio check

- A Flow tab on the start or sign-in page has no studio data, so requests failed with page_not_ready. The connector now checks for the studio and, if needed, moves that account's tab to its last studio page (or the projects list) before it is used. The hotkey opens tabs straight on the studio.


## 1.2.3: account-specific studio recovery

- Preserve `/u/<account>/projects` and `/u/<account>/project/<id>` addresses when remembering or recovering a studio.
- Open an existing project in the same account when its project list cannot supply generation session data.
- Keep account identity checks before routing requests. A live browser connection does not by itself prove that requests work.

Update the files in the folder your browser actually loaded (Extensions → Flow Account Connector → Details → Loaded from), then click Reload. Keep the existing extension installed to retain pairings.

Run `node --test test/routing.test.cjs` from this connector folder for the offline routing regression check.

## 1.2.4: truthful readiness and account checks

- The green badge and dots require a loaded Flow studio with the matching signed-in account, plus
  an authenticated connection to the app. An open websocket alone no longer makes an account green.
- The popup distinguishes a connected connector from an unloaded studio. Reading status never opens
  or navigates tabs.
- Existing connections revalidate their Flow tab during restoration. Loaded project lists with the
  required session data work directly; lists missing those data can recover to an existing project,
  including when its link appears after the list loads.
- In Automated Lunch Free, **Check accounts** now performs fresh credit/session verification for all
  connected accounts in parallel. Regular background status polling remains passive. This check does
  not generate images or video.

Reload the extension in its existing folder and restart the app. Pairings remain saved.
Offline regression checks: `node --test test/*.test.cjs`.

## 1.2.5: reconnect without waiting for studio readiness

The authenticated local connection now restores independently of page readiness. Previously a missing
studio field could prevent the socket from connecting, leaving the app unable to send Check accounts
requests that would recover the studio. The badge still requires a loaded, matching studio before
turning green. Every actual request still checks the account identity and studio data before execution.
Reload the existing extension once; open Flow tabs and saved pairings are kept.

## 1.2.6: keep live status and tab ids current

- The popup refreshes while it is open, including after a reconnect. Connected-but-loading studios
  use amber and explicitly say they are connected to the app.
- Restoration keeps the current working tab id instead of replacing it with an old saved id. Status
  can find an already open replacement tab without navigating, waking or opening any tab.
- New tab ids are saved. Parallel account metadata writes are serialized so one account cannot
  overwrite another account's update.
