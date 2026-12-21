#!/bin/sh
set -eu

# Re-apply local VPS patches to the (bind-mounted) sources; idempotent and safe
# after an image rebuild that restored stock files. See /app/data/patches/.
if [ -f /app/data/patches/apply_vps_patches.py ]; then
    python3 /app/data/patches/apply_vps_patches.py || echo "[entrypoint] warning: VPS patch script reported a problem"
fi

DISPLAY_VALUE="${DISPLAY:-:99}"
XVFB_SCREEN_VALUE="${XVFB_SCREEN:-1440x900x24}"
export DISPLAY="${DISPLAY_VALUE}"

resolve_browser_path() {
python - <<'PY'
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    print(p.chromium.executable_path or "")
PY
}

if [ -z "${BROWSER_EXECUTABLE_PATH:-}" ] || [ ! -x "${BROWSER_EXECUTABLE_PATH:-}" ]; then
    detected_browser_path="$(resolve_browser_path 2>/dev/null | tr -d '\r' | tail -n 1)"
    if [ -n "${detected_browser_path}" ] && [ -x "${detected_browser_path}" ]; then
        export BROWSER_EXECUTABLE_PATH="${detected_browser_path}"
    fi
fi

if [ "${ALLOW_DOCKER_HEADED_CAPTCHA:-true}" = "true" ] || [ "${ALLOW_DOCKER_HEADED_CAPTCHA:-1}" = "1" ]; then
    display_suffix="$(printf '%s' "${DISPLAY}" | sed 's/^://; s/\..*$//')"
    socket_path="/tmp/.X11-unix/X${display_suffix}"

    mkdir -p /tmp/.X11-unix
    rm -f "/tmp/.X${display_suffix}-lock"

    echo "[entrypoint] starting Xvfb on DISPLAY=${DISPLAY} (${XVFB_SCREEN_VALUE})"
    Xvfb "${DISPLAY}" -screen 0 "${XVFB_SCREEN_VALUE}" -ac +extension RANDR >/tmp/xvfb.log 2>&1 &

    waited=0
    while [ ! -S "${socket_path}" ] && [ "${waited}" -lt 100 ]; do
        sleep 0.1
        waited=$((waited + 1))
    done

    if [ ! -S "${socket_path}" ]; then
        echo "[entrypoint] failed to start Xvfb, socket not ready: ${socket_path}" >&2
        exit 1
    fi

    echo "[entrypoint] starting socat remote debugging bridge on :9222"
    socat TCP-LISTEN:9222,fork,reuseaddr TCP:127.0.0.1:9221 >/tmp/socat.log 2>&1 &

    # Remote desktop for manual Google sign-in: noVNC via `tailscale serve --https=6081 http://127.0.0.1:6080`.
    if [ "${ENABLE_VNC:-1}" = "1" ]; then
        echo "[entrypoint] starting noVNC desktop (fluxbox + x11vnc :5900 + websockify :6080)"
        fluxbox >/tmp/fluxbox.log 2>&1 &
        x11vnc -display "${DISPLAY}" -rfbport 5900 -forever -shared -nopw -listen 127.0.0.1 >/tmp/x11vnc.log 2>&1 &
        websockify --web /usr/share/novnc 0.0.0.0:6080 127.0.0.1:5900 >/tmp/websockify.log 2>&1 &
    fi

    CHROME_HEADLESS_FLAG=""
    if [ "${CHROME_HEADLESS:-0}" = "1" ]; then CHROME_HEADLESS_FLAG="--headless=new"; fi
    # Residential egress: the Flow browser must leave through the SOCKS5 proxy on the
    # docker bridge, which tunnels via tailscaled-egress -> laptop exit node. Google
    # risk-flags this host's datacenter IP, so never launch the browser without it.
    FLOW_EGRESS_GW="${FLOW_EGRESS_GW:-$(python3 -c "
import socket, struct
try:
    for line in open('/proc/net/route').read().splitlines()[1:]:
        f = line.split()
        if f[1] == '00000000':
            print(socket.inet_ntoa(struct.pack('<I', int(f[2], 16))))
            break
except Exception:
    pass
" 2>/dev/null)}"
    FLOW_CHROME_PROXY="${FLOW_CHROME_PROXY:-socks5://${FLOW_EGRESS_GW:-172.18.0.1}:1055}"
    echo "[entrypoint] Flow browser egress proxy: ${FLOW_CHROME_PROXY}"
    echo "[entrypoint] starting Chrome for Testing (headed in Xvfb, headless=${CHROME_HEADLESS:-0})"
    sh -c "rm -rf /root/.config/google-chrome-for-testing/Singleton*" 2>/dev/null || true
    if [ -n "${BROWSER_EXECUTABLE_PATH:-}" ] && [ -x "${BROWSER_EXECUTABLE_PATH}" ]; then
        "${BROWSER_EXECUTABLE_PATH}" \
            ${CHROME_HEADLESS_FLAG} \
            --user-data-dir=/root/.config/google-chrome-for-testing \
            --no-sandbox \
            --no-first-run \
            --no-default-browser-check \
            --disable-gpu \
            --disable-software-rasterizer \
            --disable-blink-features=AutomationControlled \
            --proxy-server="${FLOW_CHROME_PROXY}" \
            --proxy-bypass-list="127.0.0.1;localhost;[::1]" \
            --remote-debugging-port=9221 \
            --load-extension=/app/browser-extension \
            https://flow.google.com/projects >/tmp/chrome.log 2>&1 &
        python3 /app/scripts/auto_connect_tabs.py >/tmp/auto_connect.log 2>&1 &
    fi
fi

echo "[entrypoint] starting flow2api (headed browser mode)"
if [ -n "${BROWSER_EXECUTABLE_PATH:-}" ] && [ -x "${BROWSER_EXECUTABLE_PATH}" ]; then
    echo "[entrypoint] browser executable: ${BROWSER_EXECUTABLE_PATH}"
    "${BROWSER_EXECUTABLE_PATH}" --version || true
else
    echo "[entrypoint] warning: no valid browser executable found for personal/browser captcha" >&2
fi

exec python main.py
