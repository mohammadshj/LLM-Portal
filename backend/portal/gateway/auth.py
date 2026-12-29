"""Secrets exist only during the one-time handoff and bearer verification."""

import hashlib
import ipaddress
import re
import secrets
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import PermissionDenied

from ..models import APIKey, APIKeyAuditLog
from .errors import Failure

BEARER = re.compile(r"(?i:Bearer) (sk-portal-([a-f0-9]{32})\.([A-Za-z0-9_-]{43}))")


def record(key, actor, action, **changes):
    APIKeyAuditLog.objects.create(key=key, actor=actor, action=action, changes=changes)


@sensitive_variables()
@transaction.atomic
def reveal(user, pk: int) -> str:
    key = get_object_or_404(APIKey.objects.select_for_update(), user=user, pk=pk)
    now = timezone.now()
    if (
        key.revealed_at
        or key.revoked_at
        or not key.enabled
        or key.suspended
        or key.expires_at <= now
    ):
        raise PermissionDenied("امکان دریافت این کلید وجود ندارد.")
    token = f"sk-portal-{key.public_id.hex}.{secrets.token_urlsafe(32)}"
    key.digest = hashlib.sha256(token.encode()).hexdigest()
    key.suffix = token[-4:]
    key.revealed_at = now
    key.save(update_fields=["digest", "suffix", "revealed_at"])
    record(key, user, "reveal")
    return token


def allowed(meta: dict, networks: list[str]) -> bool:
    if not networks:
        return True
    try:
        addr = ipaddress.ip_address(meta.get("REMOTE_ADDR", ""))
        if any(addr in subnet for subnet in settings.GATEWAY_TRUSTED_PROXIES):
            addr = ipaddress.ip_address(meta.get("HTTP_X_REAL_IP", ""))
        elif "HTTP_X_REAL_IP" in meta or "HTTP_X_FORWARDED_FOR" in meta:
            return False
        return any(addr in ipaddress.ip_network(net) for net in networks)
    except ValueError:
        return False


def authorize(key, meta, now):
    if not key.user.is_active:
        raise Failure(403, "account_disabled")
    state = key.state(now)
    if state in ("expired", "revoked"):
        raise Failure(401, state + "_api_key")
    if state != "active":
        raise Failure(403, "api_key_" + state)
    if not allowed(meta, key.networks):
        raise Failure(403, "ip_not_allowed")


@sensitive_variables()
def authenticate(meta: dict) -> APIKey:
    match = BEARER.fullmatch(meta.get("HTTP_AUTHORIZATION", ""))
    if not match:
        raise Failure(401, "invalid_api_key")
    key = APIKey.objects.select_related("user").filter(public_id=UUID(match[2])).first()
    if not key or not secrets.compare_digest(
        key.digest, hashlib.sha256(match[1].encode()).hexdigest()
    ):
        raise Failure(401, "invalid_api_key")
    authorize(key, meta, timezone.now())
    return key
