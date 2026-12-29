from datetime import date, timedelta

from django.db.models import Count, Avg, Q
from django.db.models.functions import TruncDate, TruncMonth
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from ..admin_common import page
from ..billing_reports import number_param, summation
from ..models import APIKey, APIRequest, CreditTransaction

CHAT = "chat/completions"
COLUMNS = [
    "id",
    "public_model",
    "started_at",
    "input_tokens",
    "output_tokens",
    "total_tokens",
    "cost_rial",
    "duration_ms",
    "first_token_ms",
    "status",
    "http_status",
    "error_code",
    "streaming",
    "billing_status",
    "billing_source",
    "endpoint",
]
ADMIN_COLUMNS = [*COLUMNS, "user__username", "key__name", "provider__name"]


def period(rows, params, field="started_at"):
    try:
        start, end = [
            date.fromisoformat(params[k]) if params.get(k) else None
            for k in ("from", "to")
        ]
        if start and end and end < start:
            raise ValueError
        if start:
            rows = rows.filter(**{field + "__date__gte": start})
        if end:
            rows = rows.filter(**{field + "__date__lte": end})
    except (ValueError, OverflowError):
        raise ValidationError("بازه زمانی معتبر نیست.") from None
    return rows


def metrics():
    return dict(
        requests=Count("pk"),
        successful=Count("pk", filter=Q(status="completed")),
        failed=Count("pk", filter=Q(status__in=["failed", "cancelled"])),
        inputs=summation("input_tokens"),
        outputs=summation("output_tokens"),
        tokens=summation("total_tokens"),
        cost_rial=summation("cost_rial"),
        average_ms=Avg("duration_ms"),
    )


def groups(rows, name, limit=None):
    query = (
        rows.values(name)
        .annotate(**metrics())
        .order_by("-cost_rial" if limit else name)
    )
    return list(query[:limit])


def usage(rows):
    totals = rows.aggregate(**metrics())
    totals.update(
        daily=groups(rows.annotate(day=TruncDate("started_at")), "day"),
        monthly=groups(rows.annotate(month=TruncMonth("started_at")), "month"),
        models=groups(rows, "public_model"),
    )
    return totals


def key_states(warning_days):
    now = timezone.now()
    valid = Q(revoked_at=None, expires_at__gt=now)
    enabled = valid & Q(enabled=True, user__is_active=True, suspended=False)
    return {
        "active": enabled & Q(starts_at__lte=now),
        "scheduled": enabled & Q(starts_at__gt=now),
        "disabled": valid
        & Q(suspended=False)
        & (Q(enabled=False) | Q(user__is_active=False)),
        "suspended": valid & Q(suspended=True),
        "expired": Q(revoked_at=None, expires_at__lte=now),
        "revoked": Q(revoked_at__isnull=False),
        "soon": valid & Q(expires_at__lte=now + timedelta(days=warning_days)),
    }


def filtered(params):
    rows = period(APIRequest.objects.all(), params)
    chat = period(
        CreditTransaction.objects.filter(kind="usage", api_request=None),
        params,
        "created_at",
    )
    keys = APIKey.objects.all()
    for arg, field in [
        ("user", "user_id"),
        ("group", "user__groups__id"),
        ("key", "key_id"),
        ("model", "model_id"),
        ("provider", "provider_id"),
    ]:
        value = number_param(params, arg)
        if value:
            rows = rows.filter(**{field: value})
            if arg == "key":
                keys = keys.filter(pk=value)
                chat = chat.filter(user_id__in=keys.values("user_id"))
            else:
                chat = chat.filter(
                    **{("model__connection_id" if arg == "provider" else field): value}
                )
                if arg in ("user", "group"):
                    keys = keys.filter(**{field: value})
    if params.get("status"):
        rows = rows.filter(status=params["status"])
        chat = chat.filter(status=params["status"])
    if params.get("type") in ("stream", "json"):
        rows = rows.filter(streaming=params["type"] == "stream")
    return rows, keys, chat


def dashboard(params, warning_days):
    rows, keys, chat = filtered(params)
    rows = rows.filter(endpoint=CHAT)
    summary = usage(rows)
    today = timezone.localdate()
    summary.update(
        keys=keys.aggregate(
            total=Count("pk"),
            **{
                name: Count("pk", filter=q)
                for name, q in key_states(warning_days).items()
            },
        ),
        today=rows.filter(started_at__date=today).count(),
        month=rows.filter(started_at__date__gte=today.replace(day=1)).count(),
        providers=groups(rows, "provider__name", 20),
        users=groups(rows, "user__username", 10),
        top_keys=list(
            rows.values("key_id", "key__name")
            .annotate(**metrics())
            .order_by("-cost_rial")[:10]
        ),
        web_rial=chat.aggregate(n=-summation("amount_rial"))["n"],
    )
    return dict(
        summary=summary,
        **page(rows.order_by("-started_at", "pk").values(*ADMIN_COLUMNS), params),
    )
