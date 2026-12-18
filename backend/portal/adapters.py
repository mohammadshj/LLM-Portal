"""Listing strategies share the pinned transport. Never follow vendor pagination URLs."""

import time
from urllib.parse import urlsplit

from . import connection_auth
from .discovery_http import DiscoveryError
from .validators import validate_connection_url


def normalize(url, kind):
    url = url.strip().rstrip("/")
    validate_connection_url(url)
    path = urlsplit(url).path
    for suffix in {
        "ollama": ["/api/tags"],
        "lmstudio": ["/api/v1/models"],
        "openrouter": ["/models/user"],
    }.get(kind, []) + ["/models", "/chat/completions"]:
        if path.endswith(suffix):
            url = url[: -len(suffix)]
            break
    if kind == "gemini":
        url = url.removesuffix("/openai")
        if not url.endswith(("/v1", "/v1beta")):
            url += "/v1beta"
    elif kind == "azure":
        if not url.endswith("/openai/v1"):
            url = url.removesuffix("/v1").removesuffix("/openai") + "/openai/v1"
    elif not urlsplit(url).path or (
        kind in ("ollama", "lmstudio", "anthropic", "openai")
        and not url.endswith("/v1")
    ):
        url += "/v1"
    return url


def chat_url(conn):
    base = conn.base_url.rstrip("/")
    if conn.discovery_type == "gemini":
        base += "/openai"
    return base + "/chat/completions"


def chat_id(conn, ident):
    return ident.removeprefix("models/") if conn.discovery_type == "gemini" else ident


def chat_headers(conn, key):
    # Official OpenAI compatibility routes use bearer tokens for inference.
    if conn.discovery_type in ("anthropic", "gemini") and conn.auth_method == "auto":
        return connection_auth.headers(conn, key, "bearer")
    return connection_auth.headers(conn, key)


def fetch_pages(conn, key, read):
    kind = conn.discovery_type
    base = conn.base_url.rstrip("/")
    path, field, params = base + "/models", "data", {}
    if kind == "ollama":
        path, field = base.removesuffix("/v1") + "/api/tags", "models"
    elif kind == "lmstudio":
        path, field = base.removesuffix("/v1") + "/api/v1/models", "models"
    elif kind == "openrouter":
        path, params = base + "/models/user", {"output_modalities": "all"}
    elif kind == "gemini":
        field, params = "models", {"pageSize": 1000}
    elif kind == "anthropic":
        params = {"limit": 1000}
    elif kind not in ("compatible", "openai", "azure"):
        raise DiscoveryError("endpoint")
    method = connection_auth.method(conn)
    auto = conn.auth_method == "auto" and bool(key)
    retried = False
    seen, rows = set(), []
    deadline = time.monotonic() + 80
    while True:
        if time.monotonic() > deadline:
            raise DiscoveryError("timeout")
        headers = connection_auth.headers(conn, key, method)
        if kind == "anthropic":
            headers["anthropic-version"] = "2023-06-01"
        try:
            page = read(path, headers, 8 * 1024 * 1024, params=params or None)
        except DiscoveryError as exc:
            if (
                not retried
                and auto
                and kind == "compatible"
                and exc.code == "auth"
                and exc.hint in connection_auth.HEADERS
                and exc.hint != method
            ):
                method = exc.hint
            elif not retried and (
                exc.code in ("timeout", "network") or exc.status in (502, 503, 504)
            ):
                time.sleep(0.25)
            else:
                raise
            retried = True
            continue
        chunk = page.get(field) if isinstance(page, dict) else None
        if not isinstance(chunk, list) or len(chunk) + len(rows) > 5000:
            raise DiscoveryError("response")
        rows.extend(chunk)
        if not any(
            page.get(k)
            for k in (
                "next",
                "nextLink",
                "@odata.nextLink",
                "has_more",
                "next_page_token",
                "nextPageToken",
                "next_cursor",
            )
        ):
            break
        if kind == "gemini":
            name, token = "pageToken", page.get("nextPageToken")
        elif kind == "anthropic" and page.get("has_more") is True:
            name, token = "after_id", page.get("last_id")
        else:
            raise DiscoveryError("pagination")
        if (
            not chunk
            or not isinstance(token, str)
            or not token
            or len(token) > 1024
            or not token.isprintable()
            or token in seen
            or len(seen) >= 19
            or (key and key in token)
        ):
            raise DiscoveryError("pagination")
        seen.add(token)
        params = {**params, name: token}
    detection = {"method": method, "scope": connection_auth.scope(conn)} if auto else {}
    return rows, detection
