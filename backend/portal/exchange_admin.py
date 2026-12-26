"""Management-only rate controls. No feed URL or provider credentials in requests."""

from decimal import Decimal
from django.conf import settings
from django.core.exceptions import ValidationError
from django.utils import timezone
from rest_framework import serializers

from . import exchange_rate as fx, pricing
from .admin_common import ManagementView, checked, page
from .models import ExchangeRate


class Manual(serializers.Serializer):
    toman = serializers.DecimalField(
        max_digits=13, decimal_places=1, min_value=Decimal("0.1"), max_value=10**11
    )
    reason = serializers.CharField(max_length=240)
    valid_until = serializers.DateTimeField()


class Policy(serializers.Serializer):
    def get_fields(self):
        return {
            key: serializers.IntegerField(min_value=a, max_value=b)
            for key, (a, b) in fx.LIMITS.items()
        }


class Approval(serializers.Serializer):
    id = serializers.IntegerField(min_value=1)


class Preview(serializers.Serializer):
    cached = serializers.DecimalField(
        max_digits=18, decimal_places=8, min_value=0, required=False
    )
    incoming = serializers.DecimalField(max_digits=18, decimal_places=8, min_value=0)
    outgoing = serializers.DecimalField(max_digits=18, decimal_places=8, min_value=0)
    markup = serializers.DecimalField(
        max_digits=7, decimal_places=3, min_value=0, max_value=1000
    )


def info(row, config):
    if not row:
        return None
    return dict(
        id=row.pk,
        toman=format(row.rate_rial_per_usd / 10, "f"),
        source=row.source,
        symbol=row.source_symbol,
        market=row.source_timestamp,
        checked=row.source_checked_at,
        published=row.source_published_at,
        fetched=row.fetched_at,
        manual=row.is_manual,
        expires=fx.expiry(row, config),
        reason=row.reason,
        actor=row.created_by.username if row.created_by_id else None,
        review=row.requires_review,
        approved_by=row.rateapproval.actor.username
        if hasattr(row, "rateapproval")
        else None,
    )


def delta(rate, base):
    if not rate or not base:
        return None
    return str(round((rate.rate_rial_per_usd / base.rate_rial_per_usd - 1) * 100, 3))


class ExchangeAdmin(ManagementView):
    def read(self, actor, params):
        state = fx.read_state()
        config = fx.options(state)
        now = timezone.now()
        rate = fx.current(state, now)
        prior = state.automatic if rate and rate.is_manual else state.previous
        history = ExchangeRate.objects.select_related(
            "created_by", "rateapproval__actor"
        ).order_by("-pk")
        kind = params.get("kind")
        if kind in ("manual", "auto"):
            history = history.filter(is_manual=kind == "manual")
        if kind == "review":
            history = history.filter(requires_review=True)
        return dict(
            enabled=settings.EXCHANGE_RATE_ENABLED,
            settings=config,
            limits=fx.LIMITS,
            current=info(rate, config),
            previous=info(prior, config),
            automatic=info(state.automatic, config),
            change=delta(rate, prior),
            pending=info(state.pending, config),
            pending_change=delta(state.pending, state.automatic),
            last_attempt=state.last_attempt,
            last_success=state.last_success,
            last_error=state.last_error,
            errors=state.errors,
            history=page(history, params, lambda r: info(r, config)),
        )

    def write(self, actor, body):
        action = body.get("action")
        if action == "refresh":
            return {"status": fx.refresh(actor=actor)}
        if action == "preview":
            state = fx.read_state()
            rate = fx.current(state)
            data = checked(Preview, body)
            result = {"rate": info(rate, fx.options(state))}
            data.setdefault("cached", data["incoming"])
            sides = ("incoming", "cached", "outgoing")
            if rate or not any(data[key] for key in sides):
                for key in sides:
                    result[key] = [
                        pricing.convert(
                            data[key], rate.rate_rial_per_usd if rate else 0, m
                        )
                        for m in (0, data["markup"])
                    ]
            return result
        schemas = {"manual": Manual, "approve": Approval, "settings": Policy}
        if not isinstance(action, str) or action not in (*schemas, "auto"):
            raise ValidationError("عملیات نامعتبر است.")
        fx.update_policy(
            actor, action, checked(schemas[action], body) if action in schemas else {}
        )
        return {"status": "ok"}
