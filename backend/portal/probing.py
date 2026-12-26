"""Explicit, bounded operator tests of the configured chat endpoint. No user messages."""

import hashlib
import json
import re
from datetime import timedelta

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.utils import timezone

from . import adapters, connection_auth
from .billing import balance, calculate_cost, locked_account
from .capabilities import connection_signature, runtime_model
from .discovery_http import DiscoveryError, credential, read_json
from .model_access import accessible_models
from .models import LanguageModel
from .permissions import is_portal_admin
from .reasoning_contracts import WIRE

PATHS = {
    "native_effort": "reasoning_effort",
    "router_effort": "reasoning.effort",
    "thinking_effort": "thinking.effort",
}
PROMPT = "What is 2+2?"
INVALID = "portal_invalid_control_47"
MAX_CALLS = 9
LIFETIME = timedelta(days=7)


def plan_for(model, contracts, efforts, cap, budget):
    conn = model.connection
    if not conn or not conn.enabled or model.provider != "openai":
        raise ValidationError("اتصال فعال برای آزمایش لازم است.")
    if not contracts or any(w not in PATHS for w in contracts):
        raise ValidationError("قرارداد آزمایش نامعتبر است.")
    key = credential(conn)
    if not efforts or any(
        not re.fullmatch(r"[\w.-]{1,32}", e, re.ASCII)
        or e == INVALID
        or (key and key in e)
        for e in efforts
    ):
        raise ValidationError("مقدار سطح آزمایشی معتبر نیست.")
    if key and key in model.model_id:
        raise ValidationError("شناسهٔ مدل نامعتبر است.")
    size = len(PROMPT.encode()) + 2 * model.framing_tokens
    runtime = runtime_model(model)
    limit = min(
        runtime.max_output_tokens,
        runtime.context_window - size,
        256,
    )
    if not (model.adaptive_min_output or 1) <= cap <= limit:
        raise ValidationError("سقف خروجی آزمایش خارج از محدودهٔ مدل است.")
    steps = [("", "")]
    for wire in dict.fromkeys(contracts):
        steps += [(wire, INVALID), *((wire, e) for e in dict.fromkeys(efforts))]
    if len(steps) > MAX_CALLS or cap * len(steps) > budget or budget > MAX_CALLS * 256:
        raise ValidationError(
            "تعداد تماس‌ها یا مجموع بودجهٔ خروجی بیش از سقف آزمایش است."
        )
    from .pricing import PriceBook

    quote = PriceBook().quote(model)
    if model.pricing_currency == "USD" and quote.status != "ok":
        raise ValidationError("تعرفه دلاری در دسترس نیست.")
    prices = [quote.reservation_input, quote.outgoing]
    cost = None if None in prices else len(steps) * calculate_cost(size, cap, *prices)
    return {
        "model": model.model_id,
        "scope": connection_signature(conn),
        "cap": cap,
        "steps": steps,
        "output_budget": budget,
        "cost_rial": cost,
        "output_parameter": model.output_parameter,
        "auth": connection_auth.method(conn),
    }


def observe(model, plan, wire, value):
    conn = model.connection
    fragment = WIRE[wire].encode({"effort": value}) if wire else {}
    payload = {
        "model": adapters.chat_id(conn, model.model_id),
        "messages": [{"role": "user", "content": PROMPT}],
        plan["output_parameter"]: plan["cap"],
        **fragment,
    }
    try:
        result = read_json(
            adapters.chat_url(conn),
            adapters.chat_headers(conn, credential(conn)),
            1024 * 1024,
            payload=payload,
        )
    except DiscoveryError as exc:
        row = {"code": exc.code, "status": exc.status}
        if exc.parameter == PATHS.get(wire) and exc.allowed:
            row["allowed"] = list(exc.allowed)
        return row
    choices = result.get("choices") if isinstance(result, dict) else None
    choice = choices[0] if isinstance(choices, list) and choices else None
    msg = choice.get("message") if isinstance(choice, dict) else None
    if not isinstance(msg, dict) or not any(
        msg.get(k)
        for k in ("content", "reasoning_content", "reasoning", "reasoning_details")
    ):
        return {"code": "response", "status": 200}
    formats = [
        k
        for k in ("reasoning", "reasoning_content")
        if isinstance(msg.get(k), str) and msg[k]
    ]
    if isinstance(msg.get("reasoning_details"), list) and msg["reasoning_details"]:
        formats.append("reasoning_details")
    return {"code": "accepted", "status": 200, "formats": formats}


def extract(rows):
    if not rows or rows[0]["code"] != "accepted":
        return {}
    facts = {}
    formats = sorted({fmt for row in rows for fmt in row.get("formats", [])})
    if formats:
        facts.update(reasoning=True, reasoning_formats=formats)
    for wire in dict.fromkeys(r["wire"] for r in rows if r["wire"]):
        tests = [r for r in rows if r["wire"] == wire]
        control = next((r for r in tests if r["value"] == INVALID), {})
        if control.get("status") not in (400, 422):
            continue
        successes = [
            r["value"]
            for r in tests
            if r["value"] != INVALID and r["code"] == "accepted"
        ]
        if successes:
            facts.update(wire=wire, efforts=successes, reasoning=True)
            break
    return facts


def advance(operator, pk, plan, index, consent):
    """Claim one call per signed step before network I/O. Abandoned calls are never retried automatically."""
    if consent is not True:
        raise ValidationError("مجوز صریح مدیر لازم است.")
    digest = hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()
    now = timezone.now().timestamp()
    with transaction.atomic():
        account = locked_account(operator.pk)
        operator = account.user
        if not is_portal_admin(operator):
            raise PermissionDenied
        model = (
            accessible_models(operator)
            .select_for_update(of=("self",))
            .filter(pk=pk)
            .first()
        )
        if model is None:
            raise PermissionDenied("به این مدل دسترسی ندارید.")

        if (
            not model.connection
            or model.model_id != plan["model"]
            or connection_signature(model.connection) != plan["scope"]
        ):
            raise ValidationError("تنظیمات اتصال تغییر کرده است.")
        steps = plan["steps"]
        refreshed = plan_for(
            model,
            [w for w, v in steps if v == INVALID],
            list(dict.fromkeys(v for w, v in steps if w and v != INVALID)),
            plan["cap"],
            plan["output_budget"],
        )
        if json.dumps(refreshed, sort_keys=True) != json.dumps(plan, sort_keys=True):
            raise ValidationError(
                "برآورد یا تنظیمات عوض شده است. پیش‌نمایش تازه بگیرید."
            )
        data = model.probe_data
        if data.get("busy_until", 0) > now:
            raise ValidationError("یک آزمایش برای این مدل در حال اجراست.")
        same = data.get("digest") == digest and data.get("expires", 0) > now
        # Reuse proven steps when an operator adds another value to an existing plan.
        history = (
            data.get("samples", [])
            if (data.get("scope"), data.get("model"), data.get("auth"))
            == (plan["scope"], model.model_id, plan["auth"])
            else []
        )
        history = [r for r in history if r["expires"] > now]
        if not same:
            if index != 0:
                raise ValidationError("این طرح آزمایش منقضی شده است.")
            prior = {}
            if history and data.get("facts_expires", 0) > now:
                prior = {k: data[k] for k in ("facts", "facts_expires", "verified_at")}
            data = {
                **prior,
                "digest": digest,
                "model": model.model_id,
                "scope": plan["scope"],
                "rows": [],
                "auth": plan["auth"],
                "samples": history,
                "expires": now + LIFETIME.total_seconds(),
            }
        if not 0 <= index < len(steps):
            raise ValidationError("شمارهٔ گام آزمایش معتبر نیست.")
        if data.get("finished") or index < len(data["rows"]):
            return data
        if index != len(data["rows"]) or index >= len(steps):
            raise ValidationError("ترتیب آزمایش معتبر نیست.")
        if any(r["code"] == "unknown" for r in data["rows"]):
            data.update(finished=True, expires=now + 300)
            model.probe_data = data
            model.save(update_fields=["probe_data"])
            return data
        wire, value = steps[index]
        cached = next(
            (
                r
                for r in reversed(history)
                if (r["wire"], r["value"], r["cap"], r["output_parameter"])
                == (wire, value, plan["cap"], plan["output_parameter"])
            ),
            None,
        )
        if not cached:
            # Diagnostics have a fixed per-call cap and do not post chat transactions.
            cost = refreshed["cost_rial"]
            if cost is None:
                raise ValidationError("برای آزمایش، ابتدا تعرفهٔ مدل را تعیین کنید.")
            if cost // len(steps) > balance(account)["credit_available_rial"]:
                raise ValidationError(
                    "اعتبار آزاد برای اجرای این گام آزمایش کافی نیست."
                )
        data["rows"].append(
            {
                "wire": wire,
                "value": value,
                "code": "unknown",
                "at": timezone.now().isoformat(),
            }
        )
        data["busy_until"] = now + 35
        model.probe_data = data
        model.save(update_fields=["probe_data"])
    row = cached["outcome"] if cached else observe(model, plan, wire, value)
    with transaction.atomic():
        model = LanguageModel.objects.select_for_update().get(pk=pk)
        data = model.probe_data
        if data.get("digest") != digest or len(data["rows"]) != index + 1:
            return data
        if cached:
            data["expires"] = min(data["expires"], cached["expires"])
            data["rows"][index].update(at=cached["at"], cached=True)
        elif row["code"] == "accepted" or (
            value == INVALID and row.get("status") in (400, 422)
        ):
            sample = {
                "wire": wire,
                "value": value,
                "outcome": row,
                "cap": plan["cap"],
                "output_parameter": plan["output_parameter"],
                "at": data["rows"][index]["at"],
                "expires": now + LIFETIME.total_seconds(),
            }
            data["samples"] = [*data.get("samples", []), sample][-40:]
        data["rows"][index].update(row)
        data["busy_until"] = 0
        data["finished"] = (
            len(steps) == index + 1
            or (index == 0 and row["code"] != "accepted")
            or row["code"]
            in (
                "auth",
                "credential",
                "rate_limit",
                "timeout",
                "credit",
                "network",
                "redirect",
                "destination",
            )
            or (row.get("status") or 0) >= 500
        )
        # Publish a completed observation set atomically; preview and partial runs
        # do not withdraw a still-current profile from active users.
        if (
            data["finished"]
            and data["rows"][0]["code"] == "accepted"
            and index == len(steps) - 1
            and (
                row["code"] in ("accepted", "parameter")
                or row.get("status") in (400, 422)
            )
        ):
            found = extract(data["rows"])
            old = data.get("facts", {})
            tested = {r["wire"] for r in data["rows"] if r["wire"]}
            if old.get("wire") and old["wire"] not in tested and not found.get("wire"):
                found = {**old, **found}
                data["expires"] = min(data["expires"], data["facts_expires"])
            data.update(
                facts=found,
                facts_expires=data["expires"],
                verified_at=timezone.now().isoformat(),
            )
        data.setdefault("facts", {})
        if data["finished"] and row["code"] not in ("accepted", "parameter"):
            data["expires"] = min(data["expires"], now + 300)
        model.probe_data = data
        model.save(update_fields=["probe_data"])
        return data


def check_non_chat(model, expected, consent):
    """Single operator-paid compatibility request, never used for discovery or billing."""
    if consent is not True:
        raise ValidationError("تأیید صریح هزینهٔ آزمایش لازم است.")
    conn = model.connection
    kind = runtime_model(model).model_type
    paths = {"embedding": "embeddings", "moderation": "moderations"}
    if (
        not conn.enabled
        or kind != expected
        or kind not in paths
        or conn.discovery_type == "anthropic"
        or model.missing_since
    ):
        raise ValidationError("آزمون برای این نوع مدل یا اتصال در دسترس نیست.")
    key = credential(conn)
    if key and key in model.model_id:
        raise ValidationError("شناسهٔ مدل نامعتبر است.")
    base = adapters.chat_url(conn).removesuffix("chat/completions")
    result = read_json(
        base + paths[kind],
        adapters.chat_headers(conn, key),
        1024 * 1024,
        payload={"model": adapters.chat_id(conn, model.model_id), "input": "Hello"},
    )
    field = "data" if kind == "embedding" else "results"
    items = result.get(field) if isinstance(result, dict) else None
    item = items[0] if isinstance(items, list) and items else None
    if isinstance(item, dict):
        if kind == "moderation" and isinstance(item.get("flagged"), bool):
            return
        vector = item.get("embedding")
        if (
            kind == "embedding"
            and isinstance(vector, list)
            and vector
            and all(type(n) in (float, int) for n in vector)
        ):
            return
    raise ValidationError("پاسخ با قالب مورد انتظار این آزمون سازگار نبود.")
