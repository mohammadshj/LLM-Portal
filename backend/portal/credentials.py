"""Authenticated encryption of operator-provided secrets, bound to one destination."""

import json
from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from django.conf import settings
from django.core.exceptions import ValidationError
from django.views.decorators.debug import sensitive_variables


@sensitive_variables()
def keyring():
    try:
        if (
            settings.LLM_CREDENTIAL_KEYS
            and settings.SECRET_KEY not in settings.LLM_CREDENTIAL_KEYS
        ):
            return MultiFernet([Fernet(k) for k in settings.LLM_CREDENTIAL_KEYS])
    except (ValueError, TypeError):
        pass
    raise ValidationError(
        "کلید مستقل LLM_CREDENTIAL_KEYS در سرور تنظیم نشده یا نامعتبر است."
    )


@sensitive_variables()
def seal(conn, secret):
    if (
        not secret
        or not secret.isascii()
        or not secret.isprintable()
        or len(secret) > 4096
    ):
        raise ValidationError("کلید API معتبر نیست.")
    data = json.dumps([conn.base_url.rstrip("/"), secret]).encode()
    return keyring().encrypt(data).decode()


@sensitive_variables()
def unseal(conn):
    try:
        base, secret = json.loads(keyring().decrypt(conn.encrypted_key.encode()))
    except (InvalidToken, ValueError):
        raise ValidationError(
            "کلید اتصال باز نشد. کلید رمزگذاری سرور را بررسی کنید."
        ) from None
    if base != conn.base_url.rstrip("/"):
        raise ValidationError("برای تغییر مقصد، کلید را جایگزین یا حذف کنید.")
    return secret
