"""Per-admission quote book. Only the request-local runtime copy gets effective prices."""

from dataclasses import dataclass
from decimal import Decimal, ROUND_CEILING, localcontext
from functools import cached_property

from django.core.exceptions import ValidationError

from . import billing, exchange_rate
from .models import ExchangeRate, PriceSnapshot

SNAPSHOT_FIELDS = tuple(field.attname for field in PriceSnapshot._meta.fields)
ADMIN_FIELDS = (*SNAPSHOT_FIELDS, "raw_cost_usd", "raw_cost_rial")
TARIFF_FIELDS = (
    "pricing_currency",
    "markup_percent",
    "input_price_per_million_usd",
    "output_price_per_million_usd",
    "input_price_per_million_rial",
    "output_price_per_million_rial",
)


def convert(price, rate, markup):
    with localcontext() as ctx:
        ctx.prec = 60
        value = price * rate * (1 + Decimal(markup) / 100)
        if not 0 <= value <= billing.MAX_PRICE:
            raise ValidationError("تعرفه تبدیل‌شده خارج از محدوده مجاز است.")
        return int(value.to_integral_value(rounding=ROUND_CEILING))


@dataclass(frozen=True)
class Quote:
    incoming: int | None
    outgoing: int | None
    status: str
    rate: ExchangeRate | None = None

    def snapshot(self, model):
        data = {
            "pricing_currency_snapshot": model.pricing_currency,
            "model_name_snapshot": model.name,
        }
        if model.pricing_currency == "USD":
            data.update(
                input_price_usd_snapshot=model.input_price_per_million_usd,
                output_price_usd_snapshot=model.output_price_per_million_usd,
                markup_percent_snapshot=model.markup_percent,
            )
            if self.rate:
                data.update(
                    exchange_rate_id=self.rate.pk,
                    exchange_rate_snapshot_rial=self.rate.rate_rial_per_usd,
                    exchange_rate_source_snapshot=self.rate.source,
                    exchange_rate_timestamp_snapshot=self.rate.source_timestamp,
                )
        return data


class PriceBook:
    @cached_property
    def rate(self):
        return exchange_rate.current()

    def quote(self, model):
        if model.pricing_currency == "IRT":
            a, b = (
                model.input_price_per_million_rial,
                model.output_price_per_million_rial,
            )
            valid = all(type(v) is int and 0 <= v <= billing.MAX_PRICE for v in (a, b))
            return Quote(a, b, "ok" if valid else "unpriced")
        a, b = model.input_price_per_million_usd, model.output_price_per_million_usd
        markup = model.markup_percent
        if (
            model.pricing_currency != "USD"
            or None in (a, b, markup)
            or min(a, b) < 0
            or not 0 <= markup <= 1000
        ):
            return Quote(None, None, "unpriced")
        if a == b == 0:
            return Quote(0, 0, "ok", self.rate)
        if not self.rate:
            return Quote(None, None, "rate_unavailable")
        try:
            ip, op = [convert(v, self.rate.rate_rial_per_usd, markup) for v in (a, b)]
        except ValidationError:
            return Quote(None, None, "overflow")
        return Quote(ip, op, "ok", self.rate)

    def apply(self, runtime):
        quote = self.quote(runtime)
        runtime.tariff = quote
        runtime.input_price_per_million_rial = quote.incoming
        runtime.output_price_per_million_rial = quote.outgoing
        return quote


def unavailable_ids(rows):
    book = PriceBook()
    return [m.pk for m in rows.iterator(chunk_size=500) if book.quote(m).status != "ok"]


def posting_snapshot(reply, incoming, outgoing):
    fields = {name: getattr(reply, name) for name in SNAPSHOT_FIELDS}
    if reply.pricing_currency_snapshot == "USD" and incoming is not None:
        with localcontext() as ctx:
            ctx.prec = 60
            raw = (
                reply.input_price_usd_snapshot * incoming
                + reply.output_price_usd_snapshot * outgoing
            ) / 1000000
            fields["raw_cost_usd"] = raw
            fields["raw_cost_rial"] = (
                int(
                    (raw * reply.exchange_rate_snapshot_rial).to_integral_value(
                        rounding=ROUND_CEILING
                    )
                )
                if raw
                else 0
            )
    return fields
