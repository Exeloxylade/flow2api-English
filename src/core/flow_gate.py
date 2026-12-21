"""Flow risk circuit breaker: refuse generation submissions while paused.

REVA opens the pause marker (a small JSON file) when Flow answers with
UNUSUAL_ACTIVITY / TOO_MUCH_TRAFFIC / TOS_VIOLATION. Every caller — the REVA
CLI and any bot that posts straight to /v1/... — is then answered with 503 and
a clear resume time instead of submitting work that only pushes the accounts
toward a 24-hour park.

Marker file: $FLOW_PAUSE_FILE or /app/data/reva_flow_pause.json (host:
/opt/flow2api/data/reva_flow_pause.json). Shape:
    {"until": <epoch>, "minutes": 60, "reason": "UNUSUAL_ACTIVITY", "count": 1}
"""
from __future__ import annotations

import json
import os
import time

from .request_id import HEADER, current_request_id

PAUSE_FILE = os.environ.get("FLOW_PAUSE_FILE", "/app/data/reva_flow_pause.json")
_BLOCK_METHODS = {b"POST", b"PUT", b"PATCH"}


def read_pause(path: str | None = None):
    """Return the active pause record, or None when there is none/expired."""
    path = path or PAUSE_FILE
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    try:
        until = float(data.get("until"))
    except (TypeError, ValueError):
        return None
    if until <= time.time():
        return None
    data["until"] = until
    return data


def _blocked(scope) -> bool:
    if scope.get("type") != "http":
        return False
    method = scope.get("method", "").encode() if isinstance(scope.get("method"), str) else scope.get("method", b"")
    if method not in _BLOCK_METHODS:
        return False
    path = scope.get("path") or ""
    return path.startswith("/v1/") and "/models" not in path


class FlowPauseMiddleware:
    """Pure ASGI so streaming endpoints are untouched when the gate is closed."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if not _blocked(scope):
            await self.app(scope, receive, send)
            return
        pause = read_pause()
        if not pause:
            await self.app(scope, receive, send)
            return
        reason = str(pause.get("reason") or "UNUSUAL_ACTIVITY")
        resume_at = time.strftime("%Y-%m-%d %H:%M:%SZ", time.gmtime(pause["until"]))
        payload = json.dumps(
            {
                "error": {
                    "message": f"Flow is paused until {resume_at} (reason: {reason}). Do not resubmit.",
                    "type": "flow_paused",
                    "code": f"FLOW_PAUSED+{reason}",
                    "resume_at": resume_at,
                    "minutes": pause.get("minutes"),
                }
            },
            ensure_ascii=False,
        ).encode("utf-8")
        headers = [
            (b"content-type", b"application/json"),
            (b"content-length", str(len(payload)).encode()),
            (b"retry-after", str(max(1, int(pause["until"] - time.time()))).encode()),
            (HEADER.lower().encode(), current_request_id().encode()),
        ]
        await send({"type": "http.response.start", "status": 503, "headers": headers})
        await send({"type": "http.response.body", "body": payload})