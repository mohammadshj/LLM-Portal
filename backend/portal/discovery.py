"""Fetch outside transactions, then reconcile one connection's exact model IDs."""

import logging
from collections import defaultdict
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from . import registry, adapters
from .capabilities import connection_signature
from .catalog_metadata import provider_facts
from .discovery_http import DiscoveryError, credential, read_json
from .models import LanguageModel, ModelConnection, SyncHistory

logger = logging.getLogger(__name__)


def clean_text(value, limit):
    return (
        isinstance(value, str)
        and 0 < len(value) <= limit
        and value.strip() == value
        and value.isprintable()
    )


def contains_credential(value, key):
    if isinstance(value, dict):
        return any(key in k or contains_credential(v, key) for k, v in value.items())
    if isinstance(value, list):
        return any(contains_credential(v, key) for v in value)
    return isinstance(value, str) and key in value


def listing(connection):
    key = credential(connection)
    kind = connection.discovery_type
    rows, detection = adapters.fetch_pages(connection, key, read_json)
    entries, errors = {}, []
    duplicates = 0
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            errors.append({"row": index, "code": "invalid_entry"})
            continue
        if kind == "gemini":
            ident = row.get("name")
        elif kind == "ollama":
            ident = row.get("model", row.get("name"))
        elif kind == "lmstudio":
            ident = row.get("key")
        else:
            ident = row.get("id")
        if not clean_text(ident, 150) or (key and key in ident):
            errors.append({"row": index, "code": "invalid_id"})
            continue
        if ident in entries:
            duplicates += 1
            continue
        name = (
            row.get("displayName")
            if kind == "gemini"
            else row.get("name", row.get("display_name"))
        )
        if not clean_text(name, 100) or (key and key in name):
            name = ident[:100]
        facts = provider_facts(row, kind)
        facts.pop("name", None)  # display name was sanitized separately
        if key and contains_credential(facts, key):
            errors.append({"row": index, "code": "invalid_metadata"})
            continue
        declared = row.get("canonical_model_id")
        author = row.get("registry_provider")
        if not clean_text(declared, 200) or (key and key in declared):
            declared, author = None, None
        if not clean_text(author, 100) or (key and key in author):
            author = None
        entries[ident] = (name, facts, index, declared, author)
    return entries, errors, duplicates, detection


def reconcile(current, models, entries, errors, duplicates, catalog, started):
    """Pure reconciliation over loaded instances, shared by preview and commit."""
    signature = connection_signature(current)
    index, preferred, cache, catalog_status, source_times = catalog
    unknown = deprecated = overrides = 0
    preview = []
    existing = defaultdict(list)
    for model in models:
        model.connection = current
        existing[model.model_id].append(model)
    new, changed, seen = [], [], []
    unchanged = 0
    for ident, (name, provider, row, declared, author) in entries.items():
        matches = existing.get(ident, [])
        if len(matches) > 1:
            errors.append({"row": row, "code": "existing_duplicates"})
            continue
        model = (
            matches[0]
            if matches
            else LanguageModel(
                connection=current,
                provider="openai",
                model_id=ident,
                name=name,
                enabled=False,
                auto_thinking=True,
                output_parameter="max_completion_tokens"
                if current.discovery_type == "openai"
                else "max_tokens",
            )
        )
        if matches:
            seen.append(model.pk)
        model.catalog_seen_at = started
        old = model.discovery_data
        managed_name = not matches or (
            old.get("managed_name", False) and model.name == old.get("name")
        )
        manual = (
            (model.canonical_provider, model.canonical_model)
            if model.canonical_model
            else None
        )
        identity, inferred, sources = index.match(
            declared or ident, author or preferred, manual
        )
        if declared and not manual:
            identity["declared_id"] = declared
        if (
            identity["status"] == "unknown"
            and not manual
            and old.get("identity", {}).get("status") != "manual"
            and old.get("identity", {}).get("declared_id") == declared
            and old.get("connection") == signature
            and old.get("model_id") == ident
            and not inferred
            and (cache == "unavailable" or "unavailable" in catalog_status.values())
        ):
            identity = old.get("identity", identity)
            inferred, sources = (
                old.get("registry", {}),
                old.get("registry_sources", {}),
            )
        if not manual and identity["status"] in ("unknown", "ambiguous"):
            fallback = registry.creator_match(declared or ident, author or preferred)
            if fallback and (
                identity["status"] == "unknown"
                or fallback[0]["status"] in ("exact", "alias")
            ):
                identity, inferred, sources = fallback
                if declared:
                    identity["declared_id"] = declared
        if name == ident[:100] and inferred.get("name"):
            name = inferred["name"]
        data = {
            "model_id": ident,
            "name": name,
            "managed_name": managed_name,
            "connection": signature,
            "provider": provider,
            "registry": inferred,
            "identity": identity,
            "registry_sources": sources,
            "registry_checked_at": {
                k: source_times[k] for k in set(sources.values()) if k in source_times
            },
        }
        if (
            old.get("provider") != provider
            or old.get("connection") != signature
            or not old.get("discovered_at")
        ):
            data["discovered_at"] = started.isoformat()
        else:
            data["discovered_at"] = old["discovered_at"]
        unknown += identity["status"] in ("unknown", "ambiguous")
        deprecated += (
            provider.get("deprecated", inferred.get("deprecated", False)) is True
        )
        overrides += bool(
            model.capability_overrides
            or model.reasoning_overrides
            or model.metadata_overrides
            or manual
            or not managed_name
        )
        model.sync_change = (
            "added" if not matches else "unchanged" if old == data else "updated"
        )
        preview.append(model)
        if old == data:
            unchanged += 1
            continue
        if managed_name:
            model.name = name
        model.discovery_data = data
        (changed if matches else new).append(model)
    result = {
        "status": "partial" if errors else "ok",
        "total": len(entries),
        "unknown": unknown,
        "deprecated": deprecated,
        "overrides": overrides,
        "added": len(new),
        "updated": len(changed),
        "unchanged": unchanged,
        "absent": sum(
            len(ms) for ident, ms in existing.items() if ident not in entries
        ),
        "duplicates": duplicates,
        "errors": len(errors),
        "issues": errors[:25],
        "registry": cache,
        "catalogs": catalog_status,
    }
    return result, new, changed, seen, preview


def preview_models(conn):
    entries, errors, duplicates, _ = listing(conn)
    models = list(conn.models.all()) if conn.pk else []
    if not conn.pk:
        conn.pk = (
            -1
        )  # transient identity for the same catalog scope checks as saved records
    result, _, _, _, rows = reconcile(
        conn,
        models,
        entries,
        errors,
        duplicates,
        registry.identity_catalog(conn),
        timezone.now(),
    )
    for m in models:
        if m.model_id not in entries:
            m.sync_change = "absent"
            rows.append(m)
    return result, rows


def fail_sync(conn, started, code, status=None):
    summary = {"status": "failed", "code": code}
    if status is not None:
        summary["http_status"] = status
    with transaction.atomic():
        if ModelConnection.objects.filter(pk=conn.pk, sync_started_at=started).update(
            sync_result=summary
        ):
            SyncHistory.objects.create(
                connection=conn, started_at=started, summary=summary
            )


def sync_models(pk):
    started = timezone.now()
    with transaction.atomic():
        conn = ModelConnection.objects.select_for_update().get(pk=pk)
        if not conn.enabled:
            raise DiscoveryError("disabled")
        if (
            conn.sync_result.get("status") == "running"
            and conn.sync_started_at
            and conn.sync_started_at > started - timedelta(minutes=5)
        ):
            raise DiscoveryError("busy")
        conn.sync_started_at, conn.sync_result = started, {"status": "running"}
        conn.save(update_fields=["sync_started_at", "sync_result"])
    try:
        entries, errors, duplicates, detection = listing(conn)
        catalog = registry.identity_catalog(conn)
        with transaction.atomic():
            current = ModelConnection.objects.select_for_update().get(pk=pk)
            signature = connection_signature(conn)
            if (
                current.sync_started_at != started
                or not current.enabled
                or connection_signature(current) != signature
            ):
                raise DiscoveryError("changed")
            result, new, changed, seen, _ = reconcile(
                current,
                LanguageModel.objects.select_for_update().filter(connection=current),
                entries,
                errors,
                duplicates,
                catalog,
                started,
            )
            # Never infer absence from an empty, disjoint or partially invalid listing.
            if seen and not errors and not duplicates:
                current.models.filter(
                    catalog_seen_at__isnull=False, missing_since=None
                ).exclude(pk__in=seen).update(missing_since=started)
            LanguageModel.objects.filter(pk__in=seen).update(
                catalog_seen_at=started, missing_since=None
            )
            LanguageModel.objects.bulk_create(new, batch_size=100)
            if changed:
                LanguageModel.objects.bulk_update(
                    changed, ["name", "discovery_data"], batch_size=100
                )
            SyncHistory.objects.create(
                connection=current, started_at=started, summary=result
            )
            current.sync_result, current.last_synced_at = result, timezone.now()
            current.auth_detection = detection
            current.save(
                update_fields=["sync_result", "last_synced_at", "auth_detection"]
            )
            return result
    except DiscoveryError as exc:
        fail_sync(conn, started, exc.code, exc.status)
        raise
    except Exception as exc:
        logger.error(
            "model_discovery_internal connection_id=%s error_class=%s",
            pk,
            type(exc).__name__,
        )
        fail_sync(conn, started, "internal")
        raise DiscoveryError("internal") from None
