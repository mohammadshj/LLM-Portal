"""Credential header selection shared by discovery, verification and chat."""

import hashlib
import re

from django.core.exceptions import ValidationError

HEADERS = {
    "bearer": "Authorization",
    "x-bf-vk": "x-bf-vk",
    "x-api-key": "x-api-key",
    "x-goog-api-key": "x-goog-api-key",
}
METHODS = [(key, key) for key in ("auto", *HEADERS, "custom")]


def validate_custom(value):
    if (
        not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]{0,63}", value)
        or value.lower()
        in {
            "authorization",
            "host",
            "content-type",
            "accept",
            "via",
            "forwarded",
            "origin",
            "referer",
            "connection",
            "transfer-encoding",
            "upgrade",
            "trailer",
            "te",
            "expect",
            "cookie",
            "set-cookie",
            "user-agent",
            "keep-alive",
            "authorization-proxy",
        }
        or value.lower().startswith(
            (
                "proxy-",
                "content-",
                "accept-",
                "sec-",
                "x-forwarded-",
                "x-original-",
                "x-rewrite-",
                "access-control-",
            )
        )
    ):
        raise ValidationError("نام هدر اعتبارنامه معتبر نیست.")


def scope(conn):
    return hashlib.sha256(
        repr(
            (
                conn.base_url.rstrip("/"),
                conn.api_key_env,
                *((conn.credential_version,) if conn.credential_version else ()),
                conn.auth_method,
                conn.custom_auth_header,
            )
        ).encode()
    ).hexdigest()


def method(conn):
    if conn.auth_method != "auto":
        return conn.auth_method
    native = {"anthropic": "x-api-key", "gemini": "x-goog-api-key", "azure": "api-key"}
    if conn.discovery_type in native:
        return native[conn.discovery_type]
    memo = conn.auth_detection
    return (
        memo["method"]
        if memo.get("scope") == scope(conn) and memo.get("method") in HEADERS
        else "bearer"
    )


def headers(conn, key, selected=None):
    if not key:
        return {}
    if not key.isascii() or not key.isprintable():
        raise ValidationError("مقدار کلید در محیط سرور نامعتبر است.")
    selected = selected or method(conn)
    if selected == "api-key":
        return {"api-key": key}
    if selected == "custom":
        validate_custom(conn.custom_auth_header)
        return {conn.custom_auth_header: key}
    return {HEADERS[selected]: ("Bearer " if selected == "bearer" else "") + key}


def auth_hint(body):
    if not isinstance(body, dict):
        return None
    err = body.get("error")
    err = err if isinstance(err, dict) else {}
    if "virtual_key_required" in (body.get("type"), err.get("type"), err.get("code")):
        return "x-bf-vk"
    msg = str(err.get("message", ""))[:1000].lower()
    candidates = [
        h for h in HEADERS if h != "bearer" and re.search(r"\b" + h + r"\b", msg)
    ]
    if len(candidates) == 1 and any(
        t in msg for t in ("required", "missing", "provide")
    ):
        return candidates[0]
    return None
