"""Public catalog snapshots and provider-scoped offline imports."""

import re
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone

from .catalog_metadata import provider_facts, registry_facts
from .discovery_http import DiscoveryError, read_json
from .models import RegistrySnapshot
from .identity import IdentityIndex

URL = "https://models.dev/api.json"
MAX_BYTES = 64 * 1024 * 1024


def update_registry(provider, catalog=None):
    if catalog is None:
        catalog = read_json(URL, "", MAX_BYTES)
    entry = catalog.get(provider) if isinstance(catalog, dict) else None
    models = entry.get("models") if isinstance(entry, dict) else None
    if not isinstance(models, dict) or not models or len(models) > 30000:
        raise DiscoveryError("response")
    facts = {}
    for key, row in models.items():
        if (
            not isinstance(key, str)
            or not isinstance(row, dict)
            or row.get("id", key) != key
        ):
            raise DiscoveryError("response")
        facts[key] = registry_facts(row)
    snapshot, _ = RegistrySnapshot.objects.update_or_create(
        provider_id=provider, defaults={"models": facts, "fetched_at": timezone.now()}
    )
    return snapshot


def lookup(connection, *, fetch=True):
    provider = connection.registry_provider or (
        connection.discovery_type
        if connection.discovery_type in ("openai", "openrouter")
        else ""
    )
    if not provider:
        return {}, "off"
    cached = RegistrySnapshot.objects.filter(pk=provider).first()
    if settings.DISCOVERY_REGISTRY_OFFLINE:
        return (cached.models, "offline") if cached else ({}, "unavailable")
    if cached and cached.fetched_at >= timezone.now() - timedelta(days=1):
        return cached.models, "cached"
    if not fetch:
        return (cached.models, "stale") if cached else ({}, "unavailable")
    try:
        return update_registry(provider).models, "updated"
    except DiscoveryError:
        return (cached.models, "stale") if cached else ({}, "unavailable")


# Shared public inventories are separate from the operator's provider-scoped snapshots.
PUBLIC = {"models.dev": URL, "openrouter": "https://openrouter.ai/api/v1/models"}


def public_rows(source, catalog):
    result = {}
    if source == "models.dev":
        if not isinstance(catalog, dict):
            raise DiscoveryError("response")
        for provider, entry in catalog.items():
            if not re.fullmatch(r"[\w-]{1,100}", provider) or not isinstance(
                entry, dict
            ):
                continue
            models = entry.get("models")
            if isinstance(models, dict):
                for ident, row in models.items():
                    if (
                        isinstance(row, dict)
                        and row.get("id", ident) == ident
                        and 0 < len(ident) <= 200
                        and ident.isprintable()
                    ):
                        result.setdefault(provider, {})[ident] = registry_facts(row)
    else:
        rows = catalog.get("data") if isinstance(catalog, dict) else None
        if not isinstance(rows, list):
            raise DiscoveryError("response")
        for row in rows:
            ident = row.get("id") if isinstance(row, dict) else None
            if (
                not isinstance(ident, str)
                or len(ident) > 200
                or not ident.isprintable()
            ):
                continue
            provider, _, model = ident.partition("/")
            if model and re.fullmatch(r"[\w-]{1,100}", provider):
                facts = provider_facts(row, "openrouter")
                # The public router's wire protocol is not a third-party gateway's protocol.
                facts.pop("wire", None)
                desc = row.get("reasoning")
                if isinstance(desc, dict) and desc.get("supported_efforts") is None:
                    # A router-wide default is not evidence of another endpoint's levels.
                    facts.pop("efforts", None)
                result.setdefault(provider, {})[model] = facts
    if not result or sum(map(len, result.values())) > 80000:
        raise DiscoveryError("response")
    return result


def inventories():
    result, states = {}, {}
    for source in PUBLIC:
        pk = "@" + source
        snap = RegistrySnapshot.objects.filter(pk=pk).first()
        failed = "catalog-unavailable-" + source
        if settings.DISCOVERY_REGISTRY_OFFLINE:
            state = "offline" if snap else "unavailable"
        elif snap and snap.fetched_at > timezone.now() - timedelta(days=1):
            state = "cached"
        elif cache.get(failed):
            state = "stale" if snap else "unavailable"
        else:
            try:
                snap = update_inventory(source)
                state = "updated"
            except DiscoveryError:
                cache.set(failed, True, 300)
                state = "stale" if snap else "unavailable"
        result[source] = snap.models if snap else {}
        states[source] = state
    return result, states


def update_inventory(source, catalog=None):
    if catalog is None:
        catalog = read_json(PUBLIC[source], "", MAX_BYTES)
    rows = public_rows(source, catalog)
    snap, _ = RegistrySnapshot.objects.update_or_create(
        provider_id="@" + source,
        defaults={"models": rows, "fetched_at": timezone.now()},
    )
    return snap


def identity_catalog(conn):
    catalogs, catalog_status = inventories()
    preferred = conn.registry_provider or (
        conn.discovery_type if conn.discovery_type in ("openai", "openrouter") else ""
    )
    catalog = catalogs.get("models.dev", {}).get(preferred)
    if catalog:
        cache = catalog_status["models.dev"]
    else:
        catalog, cache = lookup(conn, fetch="models.dev" not in catalog_status)
    scoped_snapshot = (
        preferred and catalog and not catalogs.get("models.dev", {}).get(preferred)
    )
    if preferred and catalog:
        catalogs = {
            **catalogs,
            "models.dev": {**catalogs.get("models.dev", {}), preferred: catalog},
        }
    times = dict(
        RegistrySnapshot.objects.filter(
            pk__in=[*(f"@{k}" for k in catalogs), preferred]
        ).values_list("pk", "fetched_at")
    )
    source_times = {k: times["@" + k].isoformat() for k in catalogs if "@" + k in times}
    if scoped_snapshot and preferred in times:
        source_times["models.dev"] = times[preferred].isoformat()
    index = IdentityIndex(catalogs)
    return index, preferred, cache, catalog_status, source_times
