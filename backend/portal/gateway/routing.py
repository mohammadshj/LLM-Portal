"""Resolve only catalog models owned by the operator. Accept text chat parameters only."""

import json
import math
import re
from dataclasses import dataclass

from django.core.exceptions import ValidationError
from rest_framework.exceptions import ValidationError as TokenizerError

from .. import providers
from ..capabilities import runtime_model, validate_reasoning_overrides
from ..model_access import accessible_models
from ..models import LanguageModel
from ..pricing import PriceBook
from ..thinking import validate_capabilities
from ..tokens import input_counter
from .errors import Failure

RANGES = {
    "temperature": (0, 2),
    "top_p": (0, 1),
    "presence_penalty": (-2, 2),
    "frequency_penalty": (-2, 2),
}
OPTIONS = {*RANGES, "seed", "stop", "response_format"}
FIELDS = OPTIONS | {
    "model",
    "messages",
    "stream",
    "stream_options",
    "max_tokens",
    "max_completion_tokens",
}


def eligible(user, key=None, public_id=None):
    rows = accessible_models(user).filter(provider="openai", connection__enabled=True)
    if key and key.restricted:
        rows = rows.filter(pk__in=key.allowed_models.values("pk"))
    if public_id:
        rows = rows.filter(**lookup(public_id))
    book = PriceBook()
    for configured in rows:
        try:
            validate_capabilities(configured)
            validate_reasoning_overrides(configured)
            model = runtime_model(configured)
            if not model.can_chat or book.apply(model).status != "ok":
                continue
            providers._target(model, [])
        except (ValidationError, providers.ProviderError):
            continue
        yield model


def lookup(value):
    if re.fullmatch(r"model-[1-9][0-9]{0,17}", value):
        return {"pk": int(value[6:]), "public_alias__isnull": True}
    if re.fullmatch(r"alias-[a-zA-Z0-9_-]{1,80}", value):
        return {"public_alias": value[6:]}
    raise Failure(404, "model_not_found", "model")


def resolve(key, value: str) -> LanguageModel:
    if not isinstance(value, str) or not value:
        raise Failure(400, "invalid_request_error", "model")
    model = next(eligible(key.user, key, value), None)
    if not model:
        if LanguageModel.objects.filter(**lookup(value)).exists():
            raise Failure(403, "model_access_denied", "model")
        raise Failure(404, "model_not_found", "model")
    return model


def check(valid, param):
    if not valid:
        raise Failure(
            400, "invalid_request_error", param, message=f"Invalid value for {param}."
        )


def options(data, model):
    values = {k: v for k, v in data.items() if k in OPTIONS}
    supported = model.catalog_facts.get("supported_parameters")
    for name, value in values.items():
        if supported is not None and name not in supported:
            raise Failure(400, "unsupported_parameter", name)
        if name in RANGES:
            low, high = RANGES[name]
            check(
                type(value) in (int, float)
                and low <= value <= high
                and math.isfinite(value),
                name,
            )
        elif name == "seed":
            check(type(value) is int and -(2**63) <= value < 2**63, name)
        elif name == "response_format":
            check(value in ({"type": "text"}, {"type": "json_object"}), name)
        elif name == "stop":
            stops = [value] if isinstance(value, str) else value
            check(
                isinstance(stops, list)
                and 1 <= len(stops) <= 4
                and all(isinstance(s, str) and 0 < len(s) <= 256 for s in stops),
                name,
            )
    return values


@dataclass
class Plan:
    model: LanguageModel
    bound: int
    messages: list
    generation: dict
    stream: bool
    include_usage: bool


def plan(request, key, config) -> Plan:
    if request.content_type != "application/json":
        raise Failure(400, "invalid_json")
    if len(request.body) > config.max_bytes:
        raise Failure(413, "payload_too_large")
    try:
        data = json.loads(request.body.decode())
        json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
    except (ValueError, RecursionError, UnicodeError):
        raise Failure(400, "invalid_json") from None
    if not isinstance(data, dict) or data.keys() - FIELDS:
        raise Failure(
            400,
            "unsupported_parameter",
            message="Unexpected parameter. Only text Chat Completions fields are supported.",
        )
    model = resolve(key, data.get("model"))
    stream = data.get("stream", False)
    check(type(stream) is bool, "stream")
    if stream and not (model.connection.streaming_enabled and model.can_stream):
        raise Failure(400, "unsupported_parameter", "stream")
    if not stream:
        model.connection.streaming_enabled = False
    opts = data.get("stream_options", {})
    check(
        ("stream_options" not in data or stream)
        and isinstance(opts, dict)
        and not opts.keys() - {"include_usage"}
        and type(opts.get("include_usage", False)) is bool,
        "stream_options",
    )
    messages = data.get("messages")
    check(
        isinstance(messages, list) and 1 <= len(messages) <= config.max_messages,
        "messages",
    )
    try:
        count = input_counter(model.tokenizer_name)
    except TokenizerError:
        raise Failure(503, "service_unavailable") from None
    bound = model.framing_tokens
    for msg in messages:
        check(
            isinstance(msg, dict)
            and set(msg) == {"role", "content"}
            and msg["role"] in ("system", "assistant", "user")
            and isinstance(msg["content"], str)
            and msg["content"].strip(),
            "messages",
        )
        if (
            msg["role"] == "assistant"
            and model.reasoning_profile.wire == "kimi_preserved"
        ):
            raise Failure(
                400,
                "unsupported_parameter",
                "messages",
                message="This model requires preserved reasoning history.",
            )
        bound += count(msg["content"]) + model.framing_tokens
    minimum = max(
        1,
        model.adaptive_min_output or 1,
        model.reasoning_profile.defaults().get("budget", 0) + 1,
    )
    maximum = min(model.max_output_tokens, model.context_window - bound)
    if maximum < minimum or bound > model.catalog_facts.get(
        "max_input_tokens", model.context_window
    ):
        raise Failure(400, "context_length_exceeded", "messages")
    check(not ("max_tokens" in data and "max_completion_tokens" in data), "max_tokens")
    param = "max_completion_tokens" if "max_completion_tokens" in data else "max_tokens"
    limit = data.get(param, maximum)
    check(type(limit) is int and minimum <= limit <= maximum, param)
    model.max_output_tokens = limit
    return Plan(
        model,
        bound,
        messages,
        options(data, model),
        stream,
        opts.get("include_usage", False),
    )
