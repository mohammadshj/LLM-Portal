"""One trusted feed, append-only observations and a short, fenced refresh lease."""

import json
import logging
import time
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation

import httpx
from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .models import ExchangeRate, ExchangeState, RateApproval
from .permissions import is_portal_admin

URL = "https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/popular.json"
SYMBOL = "USD_IRR_FREE"
LIMITS = {
    "refresh_seconds": (60, 86400),
    "timeout_seconds": (1, 30),
    "publication_seconds": (60, 604800),
    "quote_seconds": (60, 604800),
    "change_percent": (1, 1000),
}
UNAVAILABLE = "در حال حاضر نرخ معتبر ارز در دسترس نیست. لطفاً از مدل دیگری استفاده کنید یا بعداً دوباره تلاش کنید."
log = logging.getLogger(__name__)


def options(state):
    result = {**settings.EXCHANGE_RATE_DEFAULTS, **state.preferences}
    for key, (low, high) in LIMITS.items():
        if type(result[key]) is not int or not low <= result[key] <= high:
            raise ValidationError(f"{key} باید بین {low} و {high} باشد.")
    return result


def read_state():
    return (
        ExchangeState.objects.select_related(
            "automatic", "manual", "pending", "previous"
        )
        .filter(pk=1)
        .first()
        or ExchangeState()
    )


def locked_state():
    return ExchangeState.objects.select_for_update().get_or_create(pk=1)[0]


def expiry(rate, config):
    if rate.is_manual:
        return rate.valid_until
    return min(
        rate.source_published_at + timedelta(seconds=config["publication_seconds"]),
        rate.source_timestamp + timedelta(seconds=config["quote_seconds"]),
    )


def current(state=None, now=None):
    state = state or read_state()
    now = now or timezone.now()
    if state.manual and now < state.manual.valid_until:
        return state.manual
    if state.automatic and now < expiry(state.automatic, options(state)):
        return state.automatic
    return None


def market_time(value):
    if not isinstance(value, str) or "T" not in value:
        raise ValueError
    parsed = datetime.fromisoformat(value)
    if timezone.is_naive(parsed):
        raise ValueError
    return parsed.astimezone(UTC)


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def parse(payload, config, now=None):
    now = now or timezone.now()
    try:
        feed = json.loads(
            payload,
            parse_float=Decimal,
            parse_constant=reject_constant,
            object_pairs_hook=unique_object,
        )
        meta = feed["meta"]
        if not isinstance(feed["data"], list):
            raise ValueError
        (row,) = (r for r in feed["data"] if r.get("symbol") == SYMBOL)
        price = row["price"]
        if (
            row["currency"] != "IRT"
            or meta["unit"] != "toman"
            or type(row["unit_size"]) not in (int, Decimal)
            or row["unit_size"] != 1
            or type(price) not in (int, Decimal)
            or not 0 < price <= 10**11
            or Decimal(price).as_tuple().exponent < -6
            or row["quality"] != []
            or row["stale"] is not False
            or meta["stale"] is not False
        ):
            raise ValueError
        quote, checked, published = map(
            market_time, (row["timestamp"], row["checked_at"], meta["published_at"])
        )
        if not quote <= checked <= published <= now + timedelta(minutes=2):
            raise ValueError
        rate = ExchangeRate(
            source="Iran Market Data",
            rate_rial_per_usd=Decimal(price) * 10,
            source_timestamp=quote,
            source_checked_at=checked,
            source_published_at=published,
            fetched_at=now,
        )
        if expiry(rate, config) <= now:
            raise ValidationError("مهلت اعتبار انتشار یا قیمت بازار گذشته است.")
        return rate
    except (
        ValueError,
        TypeError,
        AttributeError,
        KeyError,
        OverflowError,
        InvalidOperation,
        RecursionError,
    ):
        raise ValidationError(
            "ساختار، واحد، زمان یا کیفیت داده نرخ ارز معتبر نیست."
        ) from None


def reject_constant(_):
    raise ValueError


def download(config):
    timeout = config["timeout_seconds"]
    with httpx.Client(
        timeout=timeout,
        follow_redirects=False,
        verify=True,
        headers={"Accept-Encoding": "identity"},
    ) as client:
        for attempt in range(3):
            start = time.monotonic()
            try:
                with client.stream("GET", URL) as response:
                    status = response.status_code
                    if status == 200:
                        if (
                            response.headers.get("content-encoding", "identity").lower()
                            != "identity"
                        ):
                            raise ValidationError(
                                "فشرده‌سازی پاسخ نرخ ارز پشتیبانی نمی‌شود."
                            )
                        body = bytearray()
                        for block in response.iter_bytes():
                            if time.monotonic() - start > timeout:
                                raise httpx.ReadTimeout("deadline")
                            if len(body) + len(block) > 262144:
                                raise ValidationError(
                                    "حجم پاسخ نرخ ارز بیش از حد مجاز است."
                                )
                            body.extend(block)
                        return parse(body, config)
                    error = f"خطای HTTP {status} در دریافت نرخ ارز"
                    if status != 429 and not 500 <= status < 600:
                        raise ValidationError(error)
            except httpx.HTTPError:
                error = "ارتباط با منبع نرخ ارز برقرار نشد."
            if attempt < 2:
                time.sleep(2**attempt)
    raise ValidationError(error)


def accept(state, rate):
    if (
        state.automatic_id
        and rate.rate_rial_per_usd != state.automatic.rate_rial_per_usd
    ):
        state.previous = state.automatic
    state.automatic = rate
    state.pending = None


def record(state, rate, now):
    config = options(state)
    if expiry(rate, config) <= now:
        raise ValidationError("نرخ منقضی شده است.")
    latest = state.pending or state.automatic
    if latest:
        if (
            rate.source_published_at < latest.source_published_at
            or rate.source_timestamp < latest.source_timestamp
            or rate.source_checked_at < latest.source_checked_at
        ):
            raise ValidationError("داده دریافتی از آخرین نرخ ثبت‌شده قدیمی‌تر است.")
        if rate.source_published_at == latest.source_published_at:
            if (
                rate.source_timestamp,
                rate.rate_rial_per_usd,
                rate.source_checked_at,
            ) != (
                latest.source_timestamp,
                latest.rate_rial_per_usd,
                latest.source_checked_at,
            ):
                raise ValidationError("تعارض داده برای یک زمان انتشار")
            return
    if state.automatic:
        old = state.automatic.rate_rial_per_usd
        rate.requires_review = (
            abs(rate.rate_rial_per_usd - old) * 100 > old * config["change_percent"]
        )
        if state.pending and state.pending.rate_rial_per_usd == rate.rate_rial_per_usd:
            rate.requires_review = True
    rate.save()
    if rate.requires_review:
        state.pending = rate
        log.warning("exchange_rate_review_required id=%s", rate.pk)
    else:
        accept(state, rate)


def refresh(*, scheduled=False, actor=None):
    if not settings.EXCHANGE_RATE_ENABLED:
        return "disabled"
    token = uuid.uuid4()
    with transaction.atomic():
        state = locked_state()
        now = timezone.now()
        config = options(state)
        if state.lease and state.lease_until > now:
            return "busy"
        if (
            scheduled
            and state.last_attempt
            and now - state.last_attempt < timedelta(seconds=config["refresh_seconds"])
        ):
            return "waiting"
        state.last_attempt = now
        state.lease = token
        state.lease_until = now + timedelta(seconds=30 + 12 * config["timeout_seconds"])
        state.save()
        if actor:
            from .admin_common import audit

            audit(actor, state, "درخواست دریافت نرخ ارز")
    # No account or state lock during network I/O.
    try:
        rate = download(config)
        error = ""
    except ValidationError as exc:
        error = exc.messages[0]
    except Exception:
        error = "خطای ارتباط با سرویس نرخ ارز"
    with transaction.atomic():
        state = locked_state()
        if state.lease != token:
            return "superseded"
        now = timezone.now()
        state.lease = state.lease_until = None
        if not error:
            try:
                record(state, rate, now)
                state.last_success = now
            except ValidationError as exc:
                error = exc.messages[0]
        if error:
            state.errors = [
                {"time": now.isoformat(), "detail": error},
                *state.errors[:9],
            ]
            log.warning("exchange_rate_update_failed %s", error)
        state.last_error = error
        state.save()
        return "failed" if error else "review" if state.pending_id else "ok"


@transaction.atomic
def update_policy(actor, action, data):
    from .admin_common import audit

    if not is_portal_admin(actor):
        raise ValidationError("دسترسی مدیر ارشد لازم است.")
    state = locked_state()
    now = timezone.now()
    target = state
    if action == "manual":
        if not data["reason"].strip() or not 0 < data["toman"] <= 10**11:
            raise ValidationError("نرخ مثبت و دلیل ثبت الزامی است.")
        if not now < data["valid_until"] <= now + timedelta(days=30):
            raise ValidationError("انقضای نرخ دستی باید در ۳۰ روز آینده باشد.")
        target = state.manual = ExchangeRate.objects.create(
            is_manual=True,
            source="manual",
            source_timestamp=now,
            rate_rial_per_usd=data["toman"] * 10,
            valid_until=data["valid_until"],
            reason=data["reason"],
            created_by=actor,
        )
        message = "ثبت نرخ دستی"
    elif action == "auto":
        state.manual = None
        message = "بازگشت به نرخ خودکار"
    elif action == "approve":
        target = state.pending
        if (
            not target
            or target.pk != data["id"]
            or expiry(target, options(state)) <= now
        ):
            raise ValidationError("نرخ مشکوک تغییر کرده یا منقضی شده است.")
        RateApproval.objects.create(rate=target, actor=actor)
        accept(state, target)
        message = "تأیید نوسان نرخ ارز"
    elif action == "settings":
        state.preferences = dict(data)
        options(state)
        message = "تنظیم نرخ ارز " + str(state.preferences)
    else:
        raise ValidationError("عملیات نامعتبر است.")
    state.save()
    audit(actor, target, message, action == "manual")
