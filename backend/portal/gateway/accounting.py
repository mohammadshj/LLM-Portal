"""All writers acquire Account, APIKey, APIRequest in that order. No network calls."""

from datetime import timedelta
from math import ceil
from uuid import UUID, uuid4

from django.db import transaction
from django.db.models import Count, Min, Sum, Q
from django.utils import timezone

from .. import billing
from ..models import APIKey, APIRequest
from ..model_access import accessible_models
from ..services import settle_usage
from .auth import authorize
from .errors import Failure


def available(key: APIKey, account) -> dict:
    data = billing.balance(account)
    remaining = (
        None
        if key.limit_rial is None
        else key.limit_rial - key.spent_rial - key.held_rial
    )
    free = data["credit_available_rial"]
    return dict(
        data,
        key_limit_rial=key.limit_rial,
        key_used_rial=key.spent_rial,
        key_reserved_rial=key.held_rial,
        key_remaining_rial=remaining,
        effective_available_rial=free if remaining is None else min(free, remaining),
    )


def stamp(row: APIRequest, status: str, http: int, code: str = "") -> None:
    row.finished_at = timezone.now()
    row.duration_ms = max(
        0, round((row.finished_at - row.started_at).total_seconds() * 1000)
    )
    row.status = status
    row.http_status = http
    row.error_code = code
    row.lease_until = None


@transaction.atomic
def start(
    identity: APIKey,
    meta: dict,
    endpoint: str,
    timeout: int,
    *,
    request_id: UUID | None = None,
) -> APIRequest:
    # A pending row meters authenticated attempts, even if validation fails.
    key = (
        APIKey.objects.select_for_update(of=("self",))
        .select_related("user")
        .get(pk=identity.pk)
    )
    now = timezone.now()
    authorize(key, meta, now)
    recent = key.requests.filter(started_at__gt=now - timedelta(minutes=1))
    window = recent.aggregate(n=Count("pk"), first=Min("started_at"))
    if window["n"] >= key.rpm:
        raise Failure(
            429,
            "rate_limit_exceeded",
            retry=max(1, ceil(60 - (now - window["first"]).total_seconds())),
        )
    if key.requests.filter(status="running").count() >= key.concurrency:
        raise Failure(429, "concurrency_limit_exceeded", retry=1)
    key.last_used_at = now
    key.save(update_fields=["last_used_at"])
    return APIRequest.objects.create(
        pk=request_id or uuid4(),
        key=key,
        user=key.user,
        endpoint=endpoint,
        started_at=now,
        lease_until=now + timedelta(seconds=timeout + 60),
    )


def locked(row: APIRequest):
    account = billing.locked_account(row.user_id)
    key = (
        APIKey.objects.select_for_update(of=("self",))
        .select_related("user")
        .get(pk=row.key_id)
    )
    return account, key, APIRequest.objects.select_for_update().get(pk=row.pk)


@transaction.atomic
def reserve(row: APIRequest, meta: dict, plan) -> APIRequest:
    account, key, work = locked(row)
    now = timezone.now()
    authorize(key, meta, now)
    if (
        work.status != "running"
        or work.billing_status != "none"
        or key.version != row.key.version
        or work.lease_until <= now
    ):
        raise Failure(409, "request_conflict")
    model = plan.model
    if not accessible_models(key.user).filter(
        pk=model.pk,
        connection_id=model.connection_id,
        connection__enabled=True,
        model_id=model.model_id,
        missing_since=None,
    ).exists() or (
        key.restricted and not key.allowed_models.filter(pk=model.pk).exists()
    ):
        raise Failure(403, "model_access_denied", "model")
    quote = model.tariff
    tokens = plan.bound + model.max_output_tokens
    # Long-running requests keep their full token reservation across minute boundaries.
    recent = key.requests.filter(
        Q(started_at__gt=now - timedelta(minutes=1)) | Q(status="running")
    )
    used = recent.aggregate(n=Sum("rate_tokens"))["n"] or 0
    if used + tokens > key.tpm:
        raise Failure(429, "token_limit_exceeded", retry=60)
    hold = billing.calculate_cost(
        plan.bound, model.max_output_tokens, quote.reservation_input, quote.outgoing
    )
    if hold > billing.balance(account)["credit_available_rial"]:
        raise Failure(429, "insufficient_quota", retry=60)
    if (
        key.limit_rial is not None
        and key.spent_rial + key.held_rial + hold > key.limit_rial
    ):
        raise Failure(429, "spending_limit_exceeded", retry=60)
    account.credit_reserved_rial += hold
    billing.save_balance(account)
    key.held_rial += hold
    key.save(update_fields=["held_rial"])
    for field, value in quote.snapshot(model).items():
        setattr(work, field, value)
    work.model = model
    work.provider_id = model.connection_id
    work.public_model = model.public_id
    work.streaming = plan.stream
    work.input_bound = plan.bound
    work.reserved_tokens = work.rate_tokens = tokens
    work.estimated_rial = work.reserved_credit_rial = hold
    work.input_price_snapshot_rial = quote.incoming
    work.output_price_snapshot_rial = quote.outgoing
    work.billing_status = "held"
    work.save()
    return work


@transaction.atomic
def finish(
    row,
    status="completed",
    http=200,
    code="",
    *,
    output_bytes=0,
    reasoning_bytes=0,
    usage=None,
    first_ms=None,
):
    account, key, work = locked(row)
    if work.status != "running":
        return False
    stamp(work, status, http, code)
    work.first_token_ms = first_ms
    if work.billing_status == "held":
        key.held_rial -= work.reserved_credit_rial
        accounted = settle_usage(account, work, output_bytes, reasoning_bytes, usage)
        if work.billing_source != "unknown":
            work.rate_tokens = accounted
        key.spent_rial += work.cost_rial or 0
        key.save(update_fields=["held_rial", "spent_rial"])
    work.save()
    return True


def recover() -> int:
    expired = APIRequest.objects.filter(
        status="running", lease_until__lte=timezone.now()
    )
    return sum(
        finish(row, "failed", 504, "lease_expired") for row in expired.iterator()
    )
