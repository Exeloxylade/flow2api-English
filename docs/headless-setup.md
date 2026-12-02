# Headless Flow2API and the media CLI

**Headless server** means Flow2API runs without opening a window or launching a browser at startup. The Flow Account Connector still needs a signed-in Flow studio. Start with a normal interactive browser for sign-in and pairing; optionally run the *same browser and profile* headless afterwards. No local generation model is installed. This community integration is not an official Google API. Use an account you own and are authorized to use, and honor Flow access, verification, quotas, and terms.

## 1. Install and start the server

Install [Git](https://git-scm.com/downloads), [Python 3.11 or 3.12](https://www.python.org/downloads/) with `venv` and `pip`, and a compatible desktop Chrome, Chromium, or Edge browser for pairing. A browser does not have to be installed on the API host if you use the SSH option below. FFmpeg and FFprobe are optional for checking downloaded media. Keep the checkout and its runtime files private. Use a normal, unprivileged OS user.

**Linux:** The example uses Python 3.11. If `venv` is missing, install the matching distro package (such as `python3.11-venv` on Debian/Ubuntu). For Python 3.12, use `python3.12` and the matching `python3.12-venv` package instead.

```sh
git clone https://github.com/Exeloxylade/flow2api-English.git
cd flow2api-English
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
umask 077
.venv/bin/python start_local.py --headless --port 8000
```

**Windows PowerShell:**

```powershell
git clone https://github.com/Exeloxylade/flow2api-English.git
cd flow2api-English
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe start_local.py --headless --port 8000
```

Leave the server running. A first launch generates `config/setting.toml` with a random admin password and a separate generation key, and initializes `data/flow.db`. It does not print credentials. Open the TOML in a private editor to read the initial `[global]` admin settings. Existing settings and state are preserved; if you changed a password or API key in the dashboard, use the current value, not the original TOML value. Do not copy the example config's placeholder credentials. On Unix, the launcher refuses an existing `config/setting.toml` if group or others have permissions; run `chmod 600 config/setting.toml` before retrying. Use a private checkout (or restrictive state directory) and keep `config/setting.toml` and `data/` protected; on Windows restrict folder ACLs to your user. Never commit or share the DB, config, profile, or pairing state.

The server binds only to `127.0.0.1`. Keep the port fixed: the connector remembers it. A busy port is an error rather than an automatic move. Pick a different free port *before* first pairing if necessary, and update all URLs below. Stop with Ctrl+C when jobs are idle; restart with the same command and state directory.

### Optional: Linux Docker Engine

Use this **instead of** the native server on a Linux host, not alongside it on the same port. Default Docker `bridge` networking (even a `127.0.0.1` port publication) can give a pairing request a non-loopback peer inside the container, producing `403`. Host networking on Linux avoids that translation, while the launcher still binds only to loopback. Do not publish ports or disable the loopback/origin checks. On Docker Desktop, prefer the native venv instructions.

```sh
umask 077
mkdir -p data tmp
touch logs.txt
docker build -t flow2api-english:local .
docker run --rm --network host --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$PWD/config,dst=/app/config" \
  --mount "type=bind,src=$PWD/data,dst=/app/data" \
  --mount "type=bind,src=$PWD/tmp,dst=/app/tmp" \
  --mount "type=bind,src=$PWD/logs.txt,dst=/app/logs.txt" \
  flow2api-english:local sh -c 'umask 077; exec python start_local.py --headless --port 8000'
```

The build excludes runtime config, database, browser-data directories, and app logs. Keep other private files (key files, browser profiles, job directories) **outside** the checkout/build context. Mounts keep state across container restarts. For an existing checkout, stop other instances that use these files and ensure your host user owns the four mount sources.

## 2. Pair the browser interactively

When browser and server run on the same machine, use `http://127.0.0.1:8000`. If the server is on a machine **you control** and has no desktop, you can instead run the connector on your workstation and use a verified SSH port forward. For example, from PowerShell or a shell with OpenSSH:

```sh
ssh -N -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -L 127.0.0.1:18000:127.0.0.1:8000 your-server
```

Replace `your-server` with your configured SSH destination. Verify the server host key before relying on the tunnel. Leave SSH running and use `http://127.0.0.1:18000` for dashboard, pairing, and CLI. Use the same local port on reconnect. Do not expose the admin UI, CDP or VNC. Only pair through a tunnel if both endpoints are trusted: clicking Connect shares a scoped Google session with that Flow2API instance. An already-paired VPS does not need a new pairing just to call its media API.

1. Open `/setup` on the loopback origin above. Download **Flow Account Connector** and extract it to a permanent private folder outside the repo. In `chrome://extensions` or `edge://extensions`, enable Developer mode and **Load unpacked** the folder containing `manifest.json`. Keep it at the same path.
2. Use a dedicated browser profile. Sign in to `https://flow.google.com` normally and enter the studio with the intended Google account. Complete any provider prompts yourself. Never export/copy browser cookies between machines.
3. Open `/login` on the same loopback origin and sign into Flow2API. In **Accounts**, choose **My own Chrome / Edge** if the browser selector is shown. Click **Connect Google Flow** and copy the one-use code. From the signed-in Flow studio in that browser profile, open **Flow Account Connector**, paste the code, and click **Connect this account**. Keep the popup open until it finishes.
4. Keep the signed-in studio open. Check the connector's ready indicator and the dashboard account status. An enabled account, an open socket, and a ready matching studio are different states. For an existing deployment, check **Settings → Captcha settings** if another method is explicitly configured. Use the intended paired-tab method; a provider or verification rejection is not fixed by switching identities or replaying the call.

### Optional: close the browser UI after pairing

Use this only if you can pair first in an ordinary visible window **on the machine and OS user that will run the browser**. Workstation-browser pairing through SSH does not move that browser to the VPS. Use a full [Chromium build from Playwright](https://playwright.dev/python/docs/chrome-extensions) or another Chromium build that accepts unpacked extension launch flags, not the `chrome-headless-shell` binary. The example below is Linux; install the browser and its system dependencies on the browser host before pairing. Do not disable the browser sandbox or put debugging flags on the browser.

```sh
.venv/bin/python -m playwright install --with-deps chromium
browser=$(.venv/bin/python -c 'from playwright.sync_api import sync_playwright; p=sync_playwright().start(); print(p.chromium.executable_path); p.stop()')
state="$HOME/.local/state/flow2api"
(umask 077; mkdir -p "$state")
connector="$state/Flow-Account-Connector"  # extract the downloaded ZIP here
profile="$state/flow-profile"

# First run: visible Chromium, for the owner to sign in and pair.
"$browser" --user-data-dir="$profile" --load-extension="$connector" https://flow.google.com/projects
```

After pairing, wait until idle and exit Chromium cleanly. Start the same binary with the same paths, now with `--headless`:

```sh
"$browser" --headless --user-data-dir="$profile" --load-extension="$connector" https://flow.google.com/projects
```

Run only one browser process per profile. Enter the same studio or project URL used by the working profile if needed. Check readiness again before generating; if headless startup or account verification fails, return to the normal visible browser and resolve the sign-in there. This is profile reuse, not automated login. Loading an extension headless does not prove Google will accept generation requests. No credentials are copied to a different OS user, machine, or profile.

## 3. Call the image and video tools

Set `FLOW2API_KEY_FILE` to an **absolute path** to a private, one-line text file containing the current **Flow2API generation API key** (or pass `--key-file` before the CLI command). It is not the dashboard password, a Google cookie, or a Gemini API key. Create the file in a private editor outside the repo; use mode `0600` on Unix and restrict ACLs on Windows. If this is a fresh install, use `[global].api_key`; after a rotation use **Settings → Current API Key**. The API key is sent only to the selected loopback origin.

From the repo, run the standard-library CLI with Python (on Windows use `py -3.12` in place of `python3`):

```sh
python3 tools/flow2api_cli.py --url http://127.0.0.1:8000 health
python3 tools/flow2api_cli.py --url http://127.0.0.1:8000 models
```

For example, set the key-file path with `export FLOW2API_KEY_FILE="$HOME/.flow2api.key"` in a Unix shell or `$env:FLOW2API_KEY_FILE = "$HOME\.flow2api.key"` in PowerShell, assuming you saved the file there. These checks consume no media credits. A catalog that returns model IDs confirms server reachability and key authentication, not generation readiness. On an SSH forward use `--url http://127.0.0.1:18000` instead. For the next steps, use an existing private job directory outside the repo. Write UTF-8 `image-prompt.txt` and `video-prompt.txt` there. Set `JOB` to its absolute path.

Confirm both model IDs in your catalog. Only run the following after the matching studio is ready and you intend to spend generation quota:

```sh
python3 tools/flow2api_cli.py --url http://127.0.0.1:8000 generate \
  --model gemini-3.1-flash-image-portrait --prompt-file "$JOB/image-prompt.txt" --output "$JOB/image-response.json"
python3 tools/flow2api_cli.py --url http://127.0.0.1:8000 generate \
  --model omni-1.2-flash-4s-portrait --prompt-file "$JOB/video-prompt.txt" --output "$JOB/video-response.json"
```

PowerShell example (set `$Job` to your job directory and use the image model and filenames above for an image):

```powershell
py -3.12 tools/flow2api_cli.py --url http://127.0.0.1:8000 generate --model omni-1.2-flash-4s-portrait --prompt-file "$Job\video-prompt.txt" --output "$Job\video-response.json"
```

The CLI sends one `POST /v1/chat/completions` per invocation and saves its non-streaming JSON response to a **new** file. It does not download media, retry generation, or print signed asset URLs. Open the response privately to read the image Markdown or video URL under `choices[0].message.content`. Check the asset host before downloading; do not forward your API key to a media CDN. Probe/decode your actual download before treating it as finished. A client timeout does not mean the server stopped the job; check **Request logs** before repeating a POST.

### Integrating a client (including Antigravity)

Keep your normal LLM configured for chat, planning, and tool selection. Have an approved terminal task run `tools/flow2api_cli.py` or have your own client make the HTTP media request. **Do not configure Flow2API as the chat model that must emit `tool_calls`.** It is not a native MCP server, Gemini TTS endpoint, or 9router OAuth provider. An OpenAI SDK can call the media endpoint directly with `base_url` set to `http://127.0.0.1:8000/v1`; the CLI's `--url` takes the origin **without** `/v1`.

Example request to `POST /v1/chat/completions` using `Content-Type: application/json` and `Authorization: Bearer <Flow2API generation key>`:

```json
{
  "model": "omni-1.2-flash-4s-portrait",
  "messages": [{"role": "user", "content": "A red paper boat drifts through a puddle, locked vertical shot."}],
  "stream": false
}
```

For an image, use the image model ID instead. Omit `tools`, `tool_choice`, `functions`, and `function_call`. Active function requests return HTTP `400` with `error.code: unsupported_tool_calling` before media dispatch; empty/default disabled options do not affect a plain media request.

## Troubleshooting

| Check | Meaning and next step |
| --- | --- |
| Connection refused / `/health` fails | Start the server or SSH forward; use the exact loopback host and port. |
| `/v1/models` returns `401` | Check the generation key file. An admin password or browser pairing code is not a generation key. |
| Pairing returns `403` | Use the loopback URL in the browser. For Linux Docker, make sure the loopback peer survives with host networking. Public/proxied dashboard URLs and cross-origin requests are not accepted. |
| Socket connected but account is not ready | Restore the original profile and same port, open the signed-in studio in that profile, and check connector readiness and dashboard account status. |
| Media endpoint returns `503` | Check that the selected model has an eligible, enabled and ready account. A working model list does not prove this. |
| Provider rejects the account/request, or a generation times out | Check Flow access, subscription/quota, Google verification, and **Request logs**. Do not immediately resubmit or try to bypass provider controls. |
| `unsupported_tool_calling` | Stop the client from sending function definitions/actions to the media endpoint. Use the CLI or the direct payload above. |

For development, run `python -X utf8 -m unittest discover -s tests` and `node --test browser-extension/test/*.test.cjs`. Tests use local HTTP/Chromium fixtures and do not perform live Google sign-in or use generation credits. See the [desktop login contract](desktop-login.md) for connector details.
