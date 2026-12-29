"""Session-only issuance and lifecycle. No administrator ever receives a bearer token."""

from datetime import timedelta
from ipaddress import ip_network

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers

from ..admin_common import checked, Confirmed, ids
from ..billing import rial
from ..models import APIKey, GatewaySettings
from .auth import record
from .routing import eligible


class Policy(serializers.ModelSerializer):
    class Meta:
        model = GatewaySettings
        fields = (
            "enabled",
            "base_url",
            "default_days",
            "max_days",
            "warning_days",
            "rpm",
            "tpm",
            "concurrency",
            "limit_rial",
            "max_messages",
            "max_bytes",
            "timeout",
            "retention_days",
        )


class Settings(Confirmed):
    user = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    name = serializers.CharField(max_length=100)
    description = serializers.CharField(max_length=500, allow_blank=True, default="")
    enabled = serializers.BooleanField()
    starts_at = serializers.DateTimeField()
    expires_at = serializers.DateTimeField()
    restricted = serializers.BooleanField()
    models = ids()
    limit_toman = serializers.DecimalField(
        max_digits=16, decimal_places=1, min_value=0, allow_null=True
    )
    rpm = serializers.IntegerField(min_value=1, max_value=100000)
    tpm = serializers.IntegerField(min_value=1, max_value=2000000000)
    concurrency = serializers.IntegerField(min_value=1, max_value=1000)
    networks = serializers.ListField(
        child=serializers.CharField(max_length=64), max_length=128
    )


class Action(Confirmed):
    reason = serializers.CharField(max_length=240, required=False, allow_blank=True)
    expires_at = serializers.DateTimeField(required=False)


def interval(start, end):
    now = timezone.now()
    if (
        not end
        or end <= max(now, start)
        or end - max(start, now) > timedelta(days=GatewaySettings.current().max_days)
    ):
        raise ValidationError(
            "تاریخ انقضا باید پس از شروع و اکنون و در محدوده مجاز باشد."
        )


def configure(actor, body, key):
    data = checked(Settings, body)
    data.pop("confirm")
    user = get_object_or_404(get_user_model(), pk=data.pop("user"))
    if key and key.user_id != user.pk:
        raise ValidationError("مالک کلید تغییرپذیر نیست.")
    interval(data["starts_at"], data["expires_at"])
    limit = data.pop("limit_toman")
    data["limit_rial"] = None if limit is None else rial(limit)
    if (
        key
        and limit is not None
        and data["limit_rial"] < key.held_rial + key.spent_rial
    ):
        raise ValidationError("سقف از مصرف و رزرو کمتر است.")
    try:
        data["networks"] = [str(ip_network(n, strict=True)) for n in data["networks"]]
    except ValueError:
        raise ValidationError("نشانی IP یا شبکه CIDR معتبر وارد کنید.") from None
    ids = set(data.pop("models"))
    if data["restricted"]:
        if not ids or not ids.issubset({m.pk for m in eligible(user)}):
            raise ValidationError(
                "حداقل یک مدل مجاز انتخاب کنید و مدل‌های غیرمجاز را حذف کنید."
            )
    elif ids:
        raise ValidationError("در حالت همه مدل‌ها، فهرست انتخاب باید خالی باشد.")
    creating = key is None
    key = key or APIKey(user=user, created_by=actor)
    changes = {}
    for field, value in data.items():
        previous = getattr(key, field)
        if creating or previous != value:
            changes[field] = (
                True
                if field in ("description", "name", "networks")
                else [str(previous), str(value)]
            )
            setattr(key, field, value)
    if not creating:
        key.version += 1
    key.save()
    old = set(key.allowed_models.values_list("pk", flat=True))
    if old != ids:
        key.allowed_models.set(ids)
        changes["models"] = [sorted(old), sorted(ids)]
    record(key, actor, "issue" if creating else "edit", **changes)
    return key


@transaction.atomic
def change(actor, body, pk=None):
    key = None
    if pk:
        key = get_object_or_404(APIKey.objects.select_for_update(), pk=pk)
        if key.revoked_at or body.get("version") != key.version:
            raise ValidationError("کلید باطل شده یا تغییر کرده است. صفحه را تازه کنید.")
    action = body.get("action")
    if (not key and action == "issue") or (key and action == "edit"):
        return configure(actor, body, key)
    if not key:
        raise ValidationError("عملیات نامعتبر است.")
    args = checked(Action, body)
    now = timezone.now()
    changes = {}
    if action == "renew":
        end = args.get("expires_at")
        interval(key.starts_at, end)
        if end <= key.expires_at:
            raise ValidationError("تاریخ تمدید باید بعد از انقضای فعلی باشد.")
        changes["expires_at"] = [key.expires_at.isoformat(), end.isoformat()]
        key.expires_at = end
    elif action == "suspend":
        key.suspended = True
    elif action == "activate":
        key.enabled = True
        key.suspended = False
    elif action in ("revoke", "replace"):
        if not args.get("reason"):
            raise ValidationError("دلیل ابطال الزامی است.")
        key.revoked_at = now
        key.revoked_by = actor
        key.revoke_reason = args["reason"]
        if action == "replace":
            interval(key.starts_at, key.expires_at)
            replacement = APIKey.objects.create(
                user_id=key.user_id,
                created_by=actor,
                starts_at=max(now, key.starts_at),
                **{
                    attr: getattr(key, attr)
                    for attr in (
                        "name",
                        "description",
                        "expires_at",
                        "enabled",
                        "suspended",
                        "restricted",
                        "rpm",
                        "tpm",
                        "concurrency",
                        "networks",
                        "limit_rial",
                    )
                },
            )
            replacement.allowed_models.set(key.allowed_models.all())
            changes["replacement"] = replacement.pk
            record(replacement, actor, "issue", previous=key.pk)
    else:
        raise ValidationError("عملیات نامعتبر است.")
    key.version += 1
    key.save()
    record(key, actor, action, **changes)
    return replacement if action == "replace" else key
