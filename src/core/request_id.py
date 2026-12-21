"""Per-request correlation id (X-Reva-Request-Id).

Every HTTP response is stamped with a 32-hex request id (echoing a valid
inbound header, otherwise generating one). The id is also exposed through a
contextvar so request_logs rows can store it and the maintainer can look the
row up with `reva flow log <id>`.
"""
import contextvars
import re
import uuid

from starlette.datastructures import MutableHeaders

request_id_var = contextvars.ContextVar("reva_request_id", default="")
_VALID = re.compile(r"^[a-f0-9]{32}$")
HEADER = "X-Reva-Request-Id"


def current_request_id() -> str:
    return request_id_var.get() or ""


class RequestIdMiddleware:
    """Pure ASGI middleware so streaming responses are untouched."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        rid = ""
        for key, value in scope.get("headers") or []:
            if key.lower() == HEADER.lower().encode():
                rid = value.decode("latin-1").strip().lower()
                break
        if not _VALID.match(rid):
            rid = uuid.uuid4().hex
        token = request_id_var.set(rid)
        try:
            async def send_with_header(message):
                if message.get("type") == "http.response.start":
                    MutableHeaders(scope=message)[HEADER] = rid
                await send(message)

            await self.app(scope, receive, send_with_header)
        finally:
            request_id_var.reset(token)
