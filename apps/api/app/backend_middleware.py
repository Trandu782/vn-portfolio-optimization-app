"""ASGI middleware for per-request runtime database backend routing."""

from __future__ import annotations

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.security import _header_value, _send_json_error
from data.context import (
    get_active_backend_id,
    get_registry,
    reset_request_db_backend,
    set_request_db_backend,
)

_HEADER_NAME = b"x-database-backend"


def _merge_vary(raw_headers: list[tuple[bytes, bytes]], token: bytes) -> None:
    token_lower = token.lower()
    for idx, (name, value) in enumerate(raw_headers):
        if name.lower() == b"vary":
            existing = [part.strip() for part in value.decode("latin-1").split(",") if part.strip()]
            if any(part.lower() == token_lower.decode("ascii") for part in existing):
                return
            existing.append(token.decode("ascii"))
            raw_headers[idx] = (name, ", ".join(existing).encode("latin-1"))
            return
    raw_headers.append((b"vary", token))


class DatabaseBackendMiddleware:
    """Resolve ``X-Database-Backend`` per request and isolate response caching."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        raw_header = _header_value(scope, _HEADER_NAME)
        requested = raw_header.strip().lower() if raw_header else ""
        explicit_selected = bool(requested and requested != "default")

        registry = get_registry()
        configured = registry.configured_backends()
        if explicit_selected and requested not in configured:
            await _send_json_error(
                send,
                400,
                f"Database backend '{requested}' is not configured "
                f"(available: {', '.join(configured) or 'none'}).",
            )
            return

        target_backend = requested if explicit_selected else None
        token = set_request_db_backend(target_backend)
        multi_backend_mode = len(configured) > 1

        async def send_with_backend_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                status = int(message.get("status", 200))
                active_id = get_active_backend_id()
                raw_headers: list[tuple[bytes, bytes]] = list(message.get("headers", ()))

                # Remove any prior backend headers before appending fresh ones.
                raw_headers = [
                    (name, val)
                    for name, val in raw_headers
                    if name.lower()
                    not in {b"x-database-backend-active", b"x-snapshot-version"}
                ]
                raw_headers.append((b"x-database-backend-active", active_id.encode("ascii")))

                ctx = registry.get_if_initialized(active_id)
                if ctx is not None and ctx.snapshot_version:
                    raw_headers.append(
                        (b"x-snapshot-version", ctx.snapshot_version.encode("ascii"))
                    )

                _merge_vary(raw_headers, b"X-Database-Backend")

                if status < 400 and (explicit_selected or multi_backend_mode):
                    rewritten: list[tuple[bytes, bytes]] = []
                    for name, val in raw_headers:
                        if name.lower() == b"cache-control" and b"public" in val.lower():
                            rewritten.append(
                                (name, b"private, max-age=0, must-revalidate")
                            )
                        else:
                            rewritten.append((name, val))
                    raw_headers = rewritten

                message["headers"] = raw_headers
            await send(message)

        try:
            await self.app(scope, receive, send_with_backend_headers)
        finally:
            reset_request_db_backend(token)


__all__ = ["DatabaseBackendMiddleware"]
