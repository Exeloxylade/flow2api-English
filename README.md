# Flow2API English

**Deploy on Ubuntu 24.04** with the [KVM4 VPS installation guide](docs/kvm4-vps.md). It covers private SSH access, browser pairing and automatic startup for this fork.

English interface and setup documentation for [TheSmallHanCat/flow2api](https://github.com/TheSmallHanCat/flow2api), maintained in [Exeloxylade/flow2api-English](https://github.com/Exeloxylade/flow2api-English).

Flow2API exposes an OpenAI-compatible API for Google Flow image and video generation using your own Google account. This community project is not an official Google API. Available models, account access, quotas, and browser requirements depend on Google Flow.

The login page, account management panel, settings, request logs, model test page, and bundled Captcha Worker settings are in English. The original upstream documentation is preserved in [README.zh-CN.md](README.zh-CN.md). The MIT license and original copyright notices are retained in [LICENSE](LICENSE).

**Running without a desktop?** Follow the [headless setup and image/video CLI guide](docs/headless-setup.md). Flow2API is a media backend: use the CLI or call its media endpoint directly, not as an LLM provider for function calling.

## Easy local Windows setup

1. Extract the Windows portable package and double-click **START - WIN.bat**. Keep its console window open while using Flow2API.
2. Your local dashboard opens automatically; no admin password, Python commands, Docker, or API-key configuration is needed. The portable package includes Python and server dependencies. A source checkout can prepare its runtime through the included PowerShell setup script.
3. Choose **Flow 1** or **Flow 2** in the dashboard and click **Open browser** or **Sign in**. The first use installs Chromium if needed and loads the included connector. Google sign-in stays manual in an ordinary browser, without an automation/debugging controller.
4. Click **Connect Google Flow** and copy the one-use pairing code. In that profile's signed-in Flow studio, open **Extensions → Flow Account Connector**, paste the code, and click **Connect this account**. Keep the popup open until verification completes.
5. Keep the Flow studios open. Use the extension's **Open background connection monitor** link, or reopen a saved browser from the dashboard, to open its background monitor. **Flow 2** has independent browser storage. **Reconnect Google** remembers the profile used to pair each managed account.

Progress, Cancel, and Retry are built into the dashboard. Managed browser profiles, the connector and account-to-profile choices persist under `%LOCALAPPDATA%\Flow2API`, independently of this source folder. Connector updates use the same loaded path and keep a full prior-folder backup. Profiles are never cleared or copied between Flow 1 and Flow 2. Existing Chrome/Edge users can choose **My own Chrome / Edge**, update the connector in its existing loaded folder, and reload it once; existing pairings remain saved. The launcher preserves server accounts/configuration, binds only to loopback, and opens a one-use local dashboard sign-in capability. If port 8000 is busy, it chooses an available port up to 8010.

The connector sends Google session cookies only after your explicit click, directly to a paired loopback server on this computer. It does not attach debugging or automation to Google sign-in. A pairing code expires after 10 minutes and can be submitted once. The browser extension is a local developer package, not a published store listing. Remote/Docker deployments keep the manual import option; opening a remote dashboard cannot launch a browser on your own computer. Google verification, Flow access, account quota, and service restrictions still apply. A successful account connection does not guarantee generation quota.

## Use with Bang Story

Use the updated [Bang Story repository](https://github.com/Exeloxylade/Bang-Story-free-version). Earlier integration work is documented in [Bang Story PR #3](https://github.com/Exeloxylade/Bang-Story-free-version/pull/3).

1. Open **Pengaturan → Google Flow** and click **Hubungkan Google Flow**.
2. Bang Story installs Python, Chromium, and this server automatically when needed, then starts the local service. Docker and manual API-key setup are not required.
3. Click **Pasang extension / panduan** for the one-time connector installation. Copy Bang Story’s pairing code, open your normal signed-in Flow studio tab, then use the extension’s **Connect this account** button. Session cookies go directly from the browser to the paired local server; they do not pass through Bang Story’s renderer or main process.
4. The server verifies the signed-in identity against Google Flow before adding or updating the account. Successful connection selects Flow for images and videos in new Bang Story projects.
5. Click **Tambah akun Google** for another account. Use **Hubungkan ulang** or **Hapus** in the account list. Use a separate normal browser profile for each account; reconnecting with a different identity is rejected.

Bang Story uses `http://127.0.0.1:8765`. If you already have an older local server installation, stop it and choose **Pengaturan lanjutan → Pasang ulang** to obtain the connector and pairing API. Updating the desktop app alone does not replace server files. Reinstallation preserves `data`, `tmp`, and `config/setting.toml`.

Browser/API tests use test doubles. Live Google authentication, account eligibility, quota, and generation still require account-level testing; Google may require verification or a fresh login.

### Shared desktop login integration

The default connection uses `browser-extension/` and `src/services/extension_login.py`. Admin-authenticated `/api/browser-login/start` creates a one-use local pairing; `/api/browser-login/extension` accepts the explicitly shared session. The older `browser_login.py` helper and `/api/tokens/browser-session` endpoint remain for compatibility, but the dashboard and updated Bang Story no longer launch the automated login helper. Registration verifies the Flow account identity, updates duplicate emails, validates reconnect targets, and re-enables a previously disabled account only after validation. The response contains account metadata and no cookies or access tokens. See [the desktop integration contract](docs/desktop-login.md).

### Keep the paired browser connected

Use **Flow Account Connector 1.4.0** from the bundled browser or dashboard download. Update files in the same loaded folder, reload the extension once while idle, then refresh existing Flow tabs once. Keep the extension installed to retain pairings. The connector sends a heartbeat every 20 seconds; the authenticated server acknowledges it, and a connection missing acknowledgments is replaced after 65 seconds using the saved pairing. Startup and 30-second alarm restoration protect open Flow tabs from browser unloading without focusing or navigating a working studio. An optional monitor checks every 20 seconds and records aggregate connection counts only. Google can still expire its login; browser protection cannot prevent Windows sleep or network outages.

Credit checks, project creation, CAPTCHA and generation stay bound to each account's verified Flow tab. Page-session renewal survives the Flow app removing bootstrap globals. A restored transport does not show ready until the matching studio is loaded; failed initial readiness checks retry in that same tab. Connector 1.4 uses Flow's already-loaded public CAPTCHA API and does not install the old page-function capture hook or inject CAPTCHA libraries/policies. Non-Windows installations can use external-browser pairing through a local/forwarded loopback address; remote hosts retain manual import. Managed browser launch requires a local Windows dashboard and admin session.

## CAPTCHA provider selection

In Settings → Captcha settings, **Automatic** uses each paired account's Flow tab. Accounts without a pairing keep their configured legacy provider, shown below the selector. This also preserves the behavior of existing paired accounts during upgrade.

Selecting **Built-in browser**, **Headed browser**, **Upstream Captcha Worker**, or an external provider explicitly routes CAPTCHA through that upstream handler, even for paired accounts. Account login and image RPC transport stay paired to the original account. Managed browser methods may open another browser, and the upstream Captcha Worker opens its own background tab; they are separate from Flow Account Connector. External providers require their own credentials. Google verification and token acceptance still apply.

Bang Story and new account pairing preserve this choice. Save **Automatic** to return to the paired-tab default. Standalone score testing is unavailable for paired-tab CAPTCHA and does not launch a browser for that mode. No connector reinstall is required for this server-side routing update.

## Add an account manually (advanced / standalone)

Standalone server users can continue to use **Accounts → Add**. This fallback is also available in Bang Story's advanced panel; it is not required for extension pairing.

1. Sign in at `https://flow.google.com` and confirm that Flow opens for the intended account.
2. In browser **DevTools (F12) → Network**, reload Flow, select its document request, and copy the complete **Cookie** value from **Headers → Request Headers**. JSON exports containing Flow and Google cookies are also accepted.
3. In **Accounts → Add**, paste into **Google Cookies**, enter the matching email in **Google Account**, and save. Leave project and proxy fields empty unless needed.

Cookies must include a Flow session cookie (`OSID` or `__Secure-OSID`) and Google account cookies such as `SID`/`SAPISID`. An old `__Secure-next-auth.session-token` alone is insufficient.

Cookies and account exports grant access to sign-in sessions. Keep them on your own server, out of commits, logs, screenshots, and support messages. Session cookies remain stored by the local browser and upstream database; this integration does not add database encryption. The Captcha Worker extension handles captcha requests and is separate from account login.

## Standalone Windows setup

Use Python 3.10 or newer. Python 3.12 is used by the Bang Story integration.

```powershell
git clone https://github.com/Exeloxylade/flow2api-English.git
cd flow2api-English
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item config/setting_example.toml config/setting.toml
```

Before starting, edit `config/setting.toml`: set a private API key, your own admin username/password, and `server.host = "127.0.0.1"` for a local-only server. The example contains placeholder credentials; do not expose it as-is. For browser mode, install Chromium with:

```powershell
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe main.py
```

Open `http://127.0.0.1:8000`, sign in with the admin credentials you configured, and select **Setup guide**. In **Settings → Captcha settings**, choose the browser/service method appropriate for your deployment. Bang Story local mode selects its built-in browser method automatically.

For a server you manage separately, enter its URL and **Flow2API API key** in Bang Story. This is not a Gemini API key or Google cookie.

## Test and connect

Omni Flash 1.2 is available as `omni-1.2-flash-<seconds>s-<orientation>`: whole seconds 3–15 for both landscape and portrait, following [Google's model documentation](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/omni-1-2-flash). The fork's older portrait-only entries for 11–15 seconds are expanded to both aspects using the same `macaron_cookie` duration keys and an independent aspect ratio. Flow requires an eligible Google AI subscription for clips over 10 seconds. Both text and reference-image generation use this model family. The `omni-1.2-flash` alias defaults to 8 seconds and follows the requested aspect ratio; generic `omni` aliases now use 1.2. Explicit `omni-1.1-flash` aliases remain available. Restart the server after updating.

- **Accounts**: add, edit, enable, disable, import, and export accounts.
- **Settings**: API key, admin password, proxies, generation timeouts, cache, and captcha/browser options.
- **Test page**: enter the server API key, select an image model, and generate a small test.
- **Request logs**: inspect request status and errors.
- **Setup guide**: available locally at `/setup`, including before signing in.

API clients use `Authorization: Bearer <your-api-key>`:

```text
GET  /v1/models
POST /v1/chat/completions
```

Use a model ID returned by `/v1/models`; supported IDs can change. For request examples, Docker deployments, model details, and advanced configuration, consult the preserved [upstream reference](README.zh-CN.md). Docker images named in the upstream reference belong to upstream and may still use its Chinese interface; build this fork's source for English pages.

## Troubleshooting

| Problem | What to check |
|---|---|
| Panel remains Chinese | Update Bang Story, stop Flow2API, choose **Pasang ulang**, and start again. |
| Missing Google Cookies | Copy complete current cookies for Flow and the Google account; do not use only an old ST. |
| Account email mismatch | Sign in with the matching account and refresh its cookies. |
| API returns 401 | Use the server API key, not the admin password, cookies, or Gemini key. |
| Account connected, generation fails | Check Flow access, quota, model ID, browser/captcha status, and request logs. |
| Standalone port differs | Standalone defaults to 8000; Bang Story local mode uses 8765. |

## Development

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
.\.venv\Scripts\python.exe -m compileall -q src
node --test browser-extension/test/*.test.cjs
```

UI translation changes preserve API field names, model IDs, authentication behavior, and account data. Browser automation still depends on an active Google session and upstream behavior; local tests do not establish that live generation works for every account.

Browser tests use Chromium installed by `python -m playwright install chromium`. `FLOW_TEST_CHROMIUM_EXECUTABLE` can select an existing Chromium executable for browser smoke checks. On Windows, run Python with `-X utf8`; set `PLAYWRIGHT_BROWSERS_PATH` to an existing shared cache when testing outside the portable runtime.
