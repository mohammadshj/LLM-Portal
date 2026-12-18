"""Whitelist the common chat/admin presentation contract. No upstream config."""

from .capabilities import current_catalog, runtime_model
from .catalog_metadata import FLAGS
from .identity import artwork


def describe_model(instance, runtime=None):
    model = runtime or runtime_model(instance)
    facts = model.catalog_facts
    conn = instance.connection
    identity = current_catalog(instance).get("identity", {})
    canonical = (
        instance.canonical_model
        or identity.get("declared_id")
        or facts.get("canonical_id")
        or identity.get("model")
    )
    provider = conn.name if conn else instance.get_provider_display()
    org, family, icon = artwork(
        canonical or model.model_id, facts, conn.preset if conn else ""
    )
    if not org and canonical:
        org, family, icon = artwork(model.model_id, facts, conn.preset if conn else "")
    return {
        "provider_group": provider,
        "provider_name": provider,
        "provider_id": conn.pk if conn else None,
        "model_id": model.model_id,
        "canonical_model_id": canonical,
        "organization": org,
        "family": family,
        "logo_key": icon,
        "model_type": model.model_type,
        "enabled": model.enabled,
        "availability_status": "missing"
        if model.missing_since
        else "listed"
        if model.catalog_seen_at
        else "manual",
        "metadata_status": identity.get("status", "unknown"),
        "capabilities": {k: facts.get(k) for k in FLAGS},
        "sources": {k: model.catalog_sources[k] for k in FLAGS if facts.get(k) is True},
        "specs": {
            k: facts[k]
            for k in (
                "context_window",
                "max_input_tokens",
                "max_output_tokens",
                "input_modalities",
                "output_modalities",
                "endpoints",
                "supported_parameters",
                "developer",
                "release_date",
                "knowledge_cutoff",
                "deprecated",
                "status",
            )
            if k in facts
        },
        "available": model.enabled and ready(model),
    }


def ready(runtime):
    return (
        runtime.can_chat
        and not runtime.reasoning_profile.unavailable_required
        and (
            runtime.provider == "demo"
            or bool(runtime.connection and runtime.connection.enabled)
        )
        and runtime.input_price_per_million_rial is not None
        and runtime.output_price_per_million_rial is not None
    )
