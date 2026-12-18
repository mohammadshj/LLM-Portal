"""Allowlisted metadata parsers for catalog and registry APIs."""

import re

from .reasoning_contracts import WIRE

FLAGS = (
    "text_input",
    "image_editing",
    "speech_recognition",
    "text_to_speech",
    "video_generation",
    "pdf_input",
    "thinking",
    "reasoning_effort",
    "embedding",
    "reranking",
    "moderation",
    "code_generation",
    "web_search",
    "multimodal_input",
    "multimodal_output",
    "text_generation",
    "chat_completions",
    "reasoning",
    "vision",
    "image_generation",
    "tool_calling",
    "streaming",
    "structured_output",
    "json_mode",
    "image_input",
    "audio_input",
    "audio_output",
    "video_input",
    "file_input",
    "parallel_tool_calling",
    "function_calling",
    "temperature",
    "top_p",
    "prompt_caching",
)
LIMITS = (
    "max_input_tokens",
    "context_window",
    "max_output_tokens",
    "provider_output_limit",
)


def positive(value):
    return type(value) is int and 0 < value <= 2147483647


def strings(value):
    return isinstance(value, list) and all(isinstance(v, str) for v in value)


def valid_effort(value):
    # Modern controls carry an opaque string, independent of the legacy slug column.
    return (
        isinstance(value, str)
        and 0 < len(value) <= 128
        and value.strip() == value
        and value.isprintable()
    )


def levels(values):
    if (
        not isinstance(values, list)
        or len(values) > 64
        or not all(valid_effort(v) for v in values)
    ):
        return []
    return list(dict.fromkeys(values))


def modalities(facts, inputs, outputs):
    if inputs and strings(inputs) and levels(inputs):
        facts.update(
            input_modalities=inputs,
            text_input="text" in inputs,
            pdf_input="pdf" in inputs,
            multimodal_input=len(set(inputs)) > 1,
        )
        facts["vision"] = "image" in inputs
        for mode in ("image", "audio", "video"):
            facts[mode + "_input"] = mode in inputs
        facts["file_input"] = bool({"file", "pdf"}.intersection(inputs))
    if outputs and strings(outputs) and levels(outputs):
        facts.update(
            output_modalities=outputs,
            video_generation="video" in outputs,
            multimodal_output=len(set(outputs)) > 1,
        )
        facts.update(
            audio_output="audio" in outputs,
            text_generation="text" in outputs,
            image_generation="image" in outputs,
        )


MODEL_TYPES = (
    "chat",
    "embedding",
    "reranking",
    "moderation",
    "image_generation",
    "image_editing",
    "speech_recognition",
    "text_to_speech",
    "video_generation",
    "audio",
    "other",
    "unknown",
)


def describe(row):
    facts = {}
    for key in (
        "name",
        "family",
        "organization",
        "developer",
        "release_date",
        "knowledge_cutoff",
        "status",
        "description",
    ):
        value = row.get(key)
        if (
            isinstance(value, str)
            and value.isprintable()
            and 0 < len(value) <= (1000 if key == "description" else 100)
        ):
            facts[key] = value
    for source, target in (
        ("canonical_model_id", "canonical_id"),
        ("knowledge", "knowledge_cutoff"),
    ):
        if valid_effort(row.get(source)):
            facts[target] = row[source]
    if type(row.get("deprecated")) is bool:
        facts["deprecated"] = row["deprecated"]
    elif facts.get("status") == "deprecated":
        facts["deprecated"] = True
    prices = row.get("pricing", row.get("cost"))
    if isinstance(prices, dict):
        facts["pricing"] = {
            k: str(v)
            for k, v in prices.items()
            if k
            in (
                "input",
                "output",
                "prompt",
                "completion",
                "image",
                "cache_read",
                "cache_write",
            )
            and re.fullmatch(r"[0-9.eE+-]{1,32}", str(v))
        }
    return facts


def registry_facts(row):
    facts = describe(row)
    for key, target in (
        ("reasoning", "reasoning"),
        ("tool_call", "tool_calling"),
        ("temperature", "temperature"),
        ("structured_output", "structured_output"),
    ):
        if type(row.get(key)) is bool:
            facts[target] = row[key]
    limits = row.get("limit")
    if isinstance(limits, dict):
        for key, target in (
            ("context", "context_window"),
            ("input", "max_input_tokens"),
            ("output", "max_output_tokens"),
        ):
            if positive(limits.get(key)):
                facts[target] = limits[key]
    modes = row.get("modalities")
    if isinstance(modes, dict):
        modalities(facts, modes.get("input"), modes.get("output"))
    option_facts(facts, row.get("reasoning_options"), registry=True)
    return facts


SEMANTICS = {"minimal", "low", "medium", "high", "maximum", "disabled", "unknown"}


def option_facts(facts, options, registry=False):
    if not isinstance(options, list) or len(options) > 16:
        return
    for opt in options:
        if not isinstance(opt, dict):
            continue
        kind = opt.get("type")
        if kind == "toggle":
            facts["reasoning_toggle"] = True
            if type(opt.get("default")) is bool:
                facts["default_enabled"] = opt["default"]
        elif kind == "budget_tokens":
            limits = {k: opt[k] for k in ("min", "max") if positive(opt.get(k))}
            facts["budget_tokens"] = limits
            values = opt.get("values", [])
            if (
                isinstance(values, list)
                and len(values) <= 64
                and all(positive(n) for n in values)
            ):
                facts["budget_presets"] = list(dict.fromkeys(values))
            else:
                # Unreadable discrete choices do not authorize a continuous range.
                facts.update(budget_presets=[], budget_tokens={})
            if positive(opt.get("default")):
                facts["default_budget"] = opt["default"]
        elif kind == "effort" and isinstance(opt.get("values"), list):
            values, labels, semantics = [], {}, {}
            for item in opt["values"][:65]:
                if isinstance(item, dict):
                    value = item.get("value")
                    if not valid_effort(value):
                        continue
                    label, meaning = item.get("label"), item.get("semantic_level")
                    if (
                        isinstance(label, str)
                        and len(label) <= 80
                        and label.isprintable()
                    ):
                        labels[value] = label
                    if isinstance(meaning, str) and meaning in SEMANTICS:
                        semantics[value] = meaning
                    values.append(value)
                elif item is not None and not (registry and item == "default"):
                    values.append(item)
            facts.update(
                efforts=levels(values), effort_labels=labels, effort_semantics=semantics
            )
            if valid_effort(opt.get("default")):
                facts["default_effort"] = opt["default"]
        else:
            continue
        if type(opt.get("required")) is bool:
            name = "budget" if kind == "budget_tokens" else kind
            facts[name + "_required"] = opt["required"]
        facts.setdefault("reasoning", True)


# An explicit null allowlist on OpenRouter means all documented gateway efforts.
# Missing supported_efforts carries no such promise. Other adapters do not use this list.
OPENROUTER_EFFORTS = ("max", "xhigh", "high", "medium", "low", "minimal", "none")


def openrouter_facts(facts, row):
    endpoints = row.get("endpoints")
    if strings(endpoints):
        facts["chat_completions"] = any(
            p in ("/chat/completions", "/api/v1/chat/completions") for p in endpoints
        )
    reasoning = row.get("reasoning")
    if not isinstance(reasoning, dict) or type(reasoning.get("mandatory")) is not bool:
        return
    facts.setdefault("reasoning", True)
    # The model-specific reasoning descriptor documents the nested chat parameter.
    facts["wire"] = "router_effort"
    facts["reasoning_mandatory"] = reasoning["mandatory"]
    if type(reasoning.get("default_enabled")) is bool:
        facts["reasoning_toggle"] = not reasoning["mandatory"]
    facts["router_budget_supported"] = reasoning.get("supports_max_tokens") is True
    facts["effort_semantics"] = {
        **facts.get("effort_semantics", {}),
        "none": "disabled",
    }
    if "supported_efforts" in reasoning:
        allowed = reasoning["supported_efforts"]
        if allowed is None:
            facts["efforts"] = list(OPENROUTER_EFFORTS)
        elif isinstance(allowed, list):
            facts["efforts"] = levels([s for s in allowed if s is not None])
        else:
            facts["efforts"] = []
    if valid_effort(reasoning.get("default_effort")):
        facts["default_effort"] = reasoning["default_effort"]
    for source, target in (
        ("default_enabled", "default_enabled"),
        ("supports_max_tokens", "router_budget_supported"),
    ):
        if type(reasoning.get(source)) is bool:
            facts[target] = reasoning[source]


def provider_facts(row, kind):
    facts = describe(row)
    modalities(facts, row.get("input_modalities"), row.get("output_modalities"))
    typ = row.get("model_type", row.get("type"))
    aliases = {
        "llm": "chat",
        "rerank": "reranking",
        "embeddings": "embedding",
        "image": "image_generation",
        "video": "video_generation",
        "tts": "text_to_speech",
        "transcription": "speech_recognition",
    }
    if isinstance(typ, str):
        typ = aliases.get(typ, typ)
        if typ in MODEL_TYPES:
            facts["model_type"] = typ
            if typ in FLAGS:
                facts[typ] = True
    endpoints = levels(row.get("endpoints", row.get("supported_endpoints")))
    if endpoints:
        facts["endpoints"] = endpoints
        if all(e.startswith("/") for e in endpoints):
            facts["chat_completions"] = any(
                e.endswith("/chat/completions") for e in endpoints
            )
            for path, kind_key in (
                ("/embeddings", "embedding"),
                ("/images/generations", "image_generation"),
                ("/images/edits", "image_editing"),
                ("/moderations", "moderation"),
                ("/rerank", "reranking"),
                ("/audio/speech", "text_to_speech"),
                ("/audio/transcriptions", "speech_recognition"),
            ):
                if any(e.endswith(path) for e in endpoints):
                    facts[kind_key] = True
    if kind == "gemini":
        methods = levels(row.get("supportedGenerationMethods"))
        if methods:
            facts.update(
                endpoints=methods, chat_completions="generateContent" in methods
            )
            if "embedContent" in methods:
                facts.update(embedding=True, model_type="embedding")
        if type(row.get("thinking")) is bool:
            facts["thinking"] = row["thinking"]
            facts["reasoning"] = row["thinking"]
    if kind == "anthropic":
        facts["chat_completions"] = True
    for name, target in (
        ("inputTokenLimit", "max_input_tokens"),
        ("outputTokenLimit", "max_output_tokens"),
        ("max_input_tokens", "max_input_tokens"),
        ("max_model_len", "context_window"),
    ):
        if positive(row.get(name)):
            facts[target] = row[name]
    caps = row.get("capabilities")
    formats = row.get("reasoning_response_formats")
    if strings(formats):
        facts["reasoning_formats"] = [
            f
            for f in ("reasoning_content", "reasoning", "reasoning_details")
            if f in formats
        ]
    if isinstance(caps, dict):
        for key in FLAGS:
            value = caps.get(key)
            if isinstance(value, dict):
                value = value.get("supported")
            if type(value) is bool:
                facts[key] = value
    if kind == "lmstudio":
        if row.get("type") in ("llm", "embedding"):
            facts["text_generation"] = row["type"] == "llm"
        if isinstance(caps, dict) and type(caps.get("trained_for_tool_use")) is bool:
            facts["tool_calling"] = caps["trained_for_tool_use"]
        if positive(row.get("max_context_length")):
            facts["context_window"] = row["max_context_length"]
    architecture = row.get("architecture")
    if isinstance(architecture, dict):
        modalities(
            facts,
            architecture.get("input_modalities"),
            architecture.get("output_modalities"),
        )
    top = row.get("top_provider")
    for key, value in (
        ("provider_output_limit", row.get("provider_output_limit")),
        ("context_window", row.get("context_length", row.get("context_window"))),
        (
            "max_output_tokens",
            top.get("max_completion_tokens")
            if isinstance(top, dict) and top.get("max_completion_tokens") is not None
            else row.get("max_output_tokens"),
        ),
    ):
        if positive(value):
            facts[key] = value
    descriptor = row.get("reasoning")
    if isinstance(descriptor, dict):
        for name, flag in (
            ("supported", "reasoning"),
            ("mandatory", "reasoning_mandatory"),
            ("can_disable", "reasoning_toggle"),
            ("default_enabled", "default_enabled"),
        ):
            if type(descriptor.get(name)) is bool:
                facts[flag] = descriptor[name]
        if isinstance(descriptor.get("supported_efforts"), list):
            facts["efforts"] = levels(descriptor["supported_efforts"])
        if valid_effort(descriptor.get("default_effort")):
            facts["default_effort"] = descriptor["default_effort"]
        budget = descriptor.get("budget_tokens")
        if isinstance(budget, dict):
            option_facts(facts, [{**budget, "type": "budget_tokens"}])
    if "supported_reasoning_efforts" in row:
        facts["efforts"] = levels(row["supported_reasoning_efforts"])
    params = row.get("supported_parameters")
    if isinstance(params, list) and all(
        isinstance(p, str) or (isinstance(p, dict) and isinstance(p.get("name"), str))
        for p in params
    ):
        names = set()
        for param in params:
            name = param.get("name") if isinstance(param, dict) else param
            if isinstance(name, str):
                names.add(name)
            if (
                name == "reasoning_effort"
                and isinstance(param, dict)
                and "options" in param
            ):
                facts["efforts"] = levels(param["options"])
                if valid_effort(param.get("default")):
                    facts["default_effort"] = param["default"]
                if type(param.get("required")) is bool:
                    facts["effort_required"] = param["required"]
        if len(names) <= 128:
            facts["supported_parameters"] = sorted(n for n in names if valid_effort(n))
        if "reasoning_effort" in names:
            facts["reasoning_effort"] = True
        if names.intersection({"reasoning", "reasoning_effort"}):
            facts.setdefault("reasoning", True)
        if "reasoning_effort" in names and kind != "openrouter":
            facts["wire"] = "native_effort"
        elif "reasoning" in names and kind == "openrouter":
            facts["wire"] = "router_effort"
        else:
            # Endpoint declares its parameter list but no supported effort dialect.
            facts["wire"] = None
        for param, flag in (
            ("tools", "tool_calling"),
            ("structured_outputs", "structured_output"),
        ):
            if kind == "openrouter" or param in names:
                facts.setdefault(flag, param in names)
        for param, flag in (
            ("parallel_tool_calls", "parallel_tool_calling"),
            ("stream", "streaming"),
            ("function_call", "function_calling"),
            ("functions", "function_calling"),
            ("temperature", "temperature"),
            ("top_p", "top_p"),
        ):
            if param in names:
                facts[flag] = True
        if "response_format" in names:
            facts.setdefault("json_mode", True)
        if kind != "openrouter":
            # Some gateways publish leaf parameter descriptors for Chat Completions.
            descriptors = {p["name"]: p for p in params if isinstance(p, dict)}
            modes = descriptors.get("thinking.type", {}).get("options")
            if (
                strings(modes)
                and "enabled" in modes
                and set(modes) <= {"enabled", "disabled"}
            ):
                facts.setdefault("reasoning", True)
                facts["reasoning_toggle"] = "disabled" in modes
                budget = descriptors.get("thinking.budget_tokens")
                if budget:
                    option_facts(
                        facts,
                        [
                            {
                                **budget,
                                "type": "budget_tokens",
                                "values": budget.get("options", []),
                            }
                        ],
                    )
                facts["wire"] = "thinking_controls"
    if facts.get("efforts") and "reasoning" not in facts:
        facts["reasoning"] = True
    if type(row.get("supports_reasoning_toggle")) is bool:
        facts["reasoning_toggle"] = row["supports_reasoning_toggle"]
        if facts["reasoning_toggle"]:
            facts.setdefault("reasoning", True)
    if valid_effort(row.get("default_reasoning_effort")):
        facts["default_effort"] = row["default_reasoning_effort"]
    if "reasoning_effort" in row and isinstance(row["reasoning_effort"], list):
        facts["efforts"] = levels(row["reasoning_effort"])
        if facts["efforts"]:
            facts.setdefault("reasoning", True)
    for path, wire in (
        ("reasoning.effort", "router_effort"),
        ("thinking.effort", "thinking_effort"),
    ):
        for desc in params if isinstance(params, list) else []:
            if isinstance(desc, dict) and desc.get("name") == path:
                facts.update(wire=wire, reasoning=True)
                if "options" in desc:
                    facts["efforts"] = levels(desc["options"])
                if valid_effort(desc.get("default")):
                    facts["default_effort"] = desc["default"]
    option_facts(facts, row.get("reasoning_options"))
    if "disabled_reasoning_efforts" in row:
        facts["disabled_efforts"] = levels(row["disabled_reasoning_efforts"])
    if type(row.get("reasoning_mandatory")) is bool:
        facts["reasoning_mandatory"] = row["reasoning_mandatory"]
    if "reasoning_contract" in row:
        wire = row["reasoning_contract"]
        facts["wire"] = wire if isinstance(wire, str) and wire in WIRE else None
    if kind == "openrouter":
        openrouter_facts(facts, row)
    if facts.get("reasoning_mandatory") is True:
        facts.setdefault("reasoning", True)
    # An explicit parameter allowlist can rule out a contradictory catalog extension.
    if isinstance(params, list) and "wire" in facts and facts["wire"] in WIRE:
        roots = {
            "native_effort": {"reasoning_effort"},
            "effort": {"reasoning_effort"},
            "router_effort": {"reasoning"},
            "thinking_effort": {"thinking"},
            "toggle_effort": {"thinking", "reasoning_effort"},
            "thinking_controls": {"thinking"},
            "budget_tokens": {"thinking"},
            "toggle": {"thinking"},
            "kimi_preserved": {"thinking"},
        }
        names = {
            p if isinstance(p, str) else p.get("name")
            for p in params
            if isinstance(p, str)
            or isinstance(p, dict)
            and isinstance(p.get("name"), str)
        }
        names.update(p.split(".")[0] for p in tuple(names))
        if "thinking.type" in names:
            names.add("thinking")
        if not roots.get(facts["wire"], set()).issubset(names):
            facts["wire"] = None
        elif facts["wire"] == "thinking_controls" and "reasoning_effort" not in names:
            facts["efforts"] = []
    return facts


def model_kind(facts, ident):
    """Hints can prevent publication. They never confer a capability."""
    if facts.get("model_type"):
        return facts["model_type"]
    for flag in (
        "reranking",
        "embedding",
        "moderation",
        "speech_recognition",
        "text_to_speech",
    ):
        if facts.get(flag) is True:
            return flag
    if facts.get("chat_completions") is True:
        return "chat"
    if facts.get("text_generation") is False or facts.get("chat_completions") is False:
        for flag in ("image_generation", "video_generation", "audio_output"):
            if facts.get(flag):
                return "audio" if flag == "audio_output" else flag
        return "other"
    for term, typ in (
        ("rerank(?:er)?", "reranking"),
        ("embed(?:ding)?s?", "embedding"),
        ("moderation", "moderation"),
        ("whisper", "speech_recognition"),
        ("tts", "text_to_speech"),
        ("dall-e|gpt-image|flux", "image_generation"),
    ):
        if re.search(r"(?:^|[._/-])(?:" + term + r")(?:$|[._:-])", ident, re.I):
            return typ
    return "chat" if facts.get("text_generation") else "unknown"
