# Flow2API on one private KVM4 VPS

Use this for a fresh Ubuntu 24.04 LTS x86-64 server with systemd and SSH. Check your actual OS, free RAM and disk first. Start with one browser profile, one authorized Google account and one job at a time. The VPS hosts the API and Chromium. Google runs generation.

## Review before upgrading

Compared [fork 7913ec6](https://github.com/Exeloxylade/flow2api-English/tree/7913ec62a3ef93e229d134c1a3eed7d54ba99cd8) with [original b9133d5](https://github.com/TheSmallHanCat/flow2api/tree/b9133d5cfc8854780e1e11711848cac80a783802). Git counted 53 fork-only and 44 upstream-only commits since f6f201c. A simulated merge conflicted in 19 files, including account handling, database, generation, UI and tests. Keep the fork as the baseline. Its 34 connector tests passed locally. No live Linux or generation test has been run.

| Priority | Work and acceptance test |
|---|---|
| Before installation | Skip docker-compose.yml, which fetches upstream latest. Both Compose variants publish port 38000 broadly. Use the fork launcher below for private binding, random credentials and paired-browser mode. |
| Before connecting clients | Test with the standalone CLI first. Send API credentials only to the configured origin. Check redirects and ensure local cache links resolve through the tunnel. |
| First upstream fixes | Review [1f0ac62](https://github.com/TheSmallHanCat/flow2api/commit/1f0ac62) in small pieces. Test non-JSON provider failures and video extension against the correct project. Preserve connector 1.4.1, frontend RPC selection and quota handling. Verify no duplicate submission on ambiguous responses. |
| Model compatibility | Compare 3f004bc, 5d11f88 and b9133d5. Preserve current model IDs as aliases. Test old portrait and landscape jobs before enabling new Omni resolutions or image options. |
| Later | Benchmark b2dadb5 pooling and caching with its race fixes on a disposable database. Test concurrent requests, token isolation and shutdown. Skip automatic key injection into test pages. |

## 1. Prepare the host

Use an existing private, non-root SSH account with sudo and a working user systemd session. Replace USER@VPS throughout. Verify the SSH host fingerprint with your hosting console. Keep only required SSH access for this installation. Do not open ports 8000, 38000, 5901 or browser debugging ports. Only trusted administrators should have shell or tunnel access.

~~~bash
cat /etc/os-release
uname -m
free -h
df -h "$HOME"
systemctl --user status --no-pager
sudo apt update
sudo apt install -y git curl python3-venv tigervnc-standalone-server tigervnc-tools xterm dbus-x11 xauth xfonts-base
sudo loginctl enable-linger "$(id -un)"
umask 077
cd "$HOME"
git clone https://github.com/Exeloxylade/flow2api-English.git
cd flow2api-English
git rev-parse HEAD
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m playwright install --with-deps chromium
.venv/bin/python -m pip check
mkdir -p ~/.config/systemd/user ~/.local/state/flow2api
.venv/bin/python -m pip freeze > ~/.local/state/flow2api/packages.txt
~~~

If you already cloned this fork into ~/flow2api-English, skip the clone command. Record the revision printed by git rev-parse for recovery. Stop on errors. The Playwright installer may request sudo for OS packages. If the repo is private, use an authorized SSH clone URL. Never embed a token in the command. Keep the checkout at this path.

## 2. Start the private API

~~~bash
cat > ~/.config/systemd/user/flow-api.service <<'UNIT'
[Unit]
Description=Private Flow2API
[Service]
WorkingDirectory=%h/flow2api-English
UMask=0077
ExecStart=%h/flow2api-English/.venv/bin/python start_local.py --headless --port 8000
Restart=on-failure
RestartSec=10
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now flow-api
curl --retry 15 --retry-connrefused --retry-delay 2 -fsS http://127.0.0.1:8000/health
chmod 600 ~/flow2api-English/config/setting.toml
ss -ltn | grep ':8000'
~~~

Expect only 127.0.0.1:8000. Read the generated admin username and password privately in config/setting.toml with a local terminal editor. Store them in your password manager. The generation API key is separate. Keep the file out of chat, Git, logs and screenshots.

## 3. Pair once inside the VPS

Create a shared launcher for visible and headless modes. It loads the pinned connector directly from the checkout. Keep the profile, extension path and Linux user unchanged.

~~~bash
cd ~/flow2api-English
cat > ~/.local/state/flow2api/browser.sh <<'SCRIPT'
#!/bin/bash
set -eu
umask 077
cd "$HOME/flow2api-English"
curl --retry 20 --retry-connrefused --retry-delay 2 --max-time 4 -fsS http://127.0.0.1:8000/health >/dev/null
browser=$(.venv/bin/python -c 'from playwright.sync_api import sync_playwright; p=sync_playwright().start(); print(p.chromium.executable_path); p.stop()')
exec "$browser" "$@" --user-data-dir="$HOME/.local/state/flow2api/profile" \
  --load-extension="$PWD/browser-extension" https://flow.google.com/projects
SCRIPT
chmod 700 ~/.local/state/flow2api/browser.sh
tigervncpasswd
tigervncserver :1 -localhost yes -geometry 1440x900 -xstartup /usr/bin/xterm
ss -ltn | grep ':5901'
~~~

Check VNC only listens on loopback. From a second terminal on your PC open the temporary tunnel and leave it running.

~~~powershell
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:15901:127.0.0.1:5901 USER@VPS
~~~

Connect a VNC viewer to 127.0.0.1 port 15901 (TigerVNC syntax 127.0.0.1::15901). In the VPS desktop xterm run the following.

~~~bash
~/.local/state/flow2api/browser.sh
~~~

1. Verify Flow Account Connector 1.4.1 at chrome://extensions. Sign into Flow manually and open a studio project. Complete any Google verification. Your PC's browser session stays on your PC.
2. Open http://127.0.0.1:8000/login in another VPS browser tab. In Accounts select **My own Chrome / Edge** if offered. Choose **Connect Google Flow**. Paste the one-use code in the connector on the signed-in studio tab and click **Connect this account**.
3. Wait for both connector readiness and matching dashboard account status. Each additional Google identity needs its own authorization. Clients share this deployment without repeating the pairing.
4. Exit Chromium cleanly using its menu. Wait for the xterm prompt. From the SSH shell run the next block. Close the VNC tunnel with Ctrl+C.

~~~bash
tigervncserver -kill :1
cat > ~/.config/systemd/user/flow-browser.service <<'UNIT'
[Unit]
Description=Flow studio Chromium
Wants=flow-api.service
After=flow-api.service
[Service]
UMask=0077
ExecStart=%h/.local/state/flow2api/browser.sh --headless
Restart=always
RestartSec=15
TimeoutStopSec=45
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now flow-browser
systemctl --user status flow-api flow-browser --no-pager
~~~

## 4. Connect clients and verify

For the first test, open a private tunnel on your PC. Leave this terminal open during use. A client running on the VPS itself uses port 8000 directly.

~~~powershell
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18000:127.0.0.1:8000 USER@VPS
~~~

Open http://127.0.0.1:18000/login and verify the studio is still ready. In a separate PowerShell window from your local fork directory, save the current generation key from Settings in a private one-line file first. Restrict file access to your user.

~~~powershell
$env:FLOW2API_KEY_FILE = "$HOME\.flow2api.key"
py -3.12 tools/flow2api_cli.py --url http://127.0.0.1:18000 health
py -3.12 tools/flow2api_cli.py --url http://127.0.0.1:18000 models
~~~

Health checks reachability. Models checks authentication. Neither proves generation. With permission to spend credits, run one small image using the [CLI examples](headless-setup.md) with port 18000. Verify the actual image. Disconnect the first PC, then check readiness and run a test from a second trusted device through its own tunnel. Repeat after a planned VPS reboot before scheduling jobs. A client must stay connected to receive synchronous results. For unattended work run the job runner on the VPS.

## 5. Recovery and updates

- For service errors inspect **journalctl --user -u flow-api -u flow-browser -n 60 --no-pager** privately. Check RAM and disk. Keep the Chromium sandbox enabled. Resolve OS sandbox errors before retrying.
- If the studio is offline, run **systemctl --user stop flow-browser**, restart the private VNC session from step 3 and open the same launcher visibly. Check sign-in and the project URL. Reconnect only if needed. Exit Chromium, stop VNC and run **systemctl --user start flow-browser**. Never open the same profile twice. Google may require future verification or decline VPS access.
- For a timeout check Request logs before resubmitting. A 503 can mean no eligible ready studio. Do not rotate identities to bypass a provider restriction.
- Before an upgrade wait for idle, stop both services with **systemctl --user stop flow-browser flow-api** and take an encrypted private snapshot including config, data, the profile, OS keyring, launcher, service files and package list. Record the Git revision. Test changes on isolated state. Roll back code and matching database together, then start both services. Keep one active owner of each profile.
- This setup serves trusted devices under one operator. For unrelated users, add a separate authenticated gateway with per-client keys, revocation, usage limits and media-route restrictions before granting access. Never publish the dashboard or grant shell access to third-party tools.

Further reading includes the [fork's browser instructions](headless-setup.md), [Playwright Chromium extensions](https://playwright.dev/python/docs/chrome-extensions), [SSH forwarding](https://man.openbsd.org/ssh.1) and [TigerVNC server options](https://manpages.ubuntu.com/manpages/noble/en/man1/tigervncserver.1.html).
