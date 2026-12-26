"""Session-authenticated provider workspace. Never serialize a connection model wholesale."""

from django.contrib.auth.models import Group
from django.db.models import Q
from django.db.models.deletion import ProtectedError
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .adapters import normalize
from .capabilities import (
    capability_details,
    current_catalog,
    runtime_model,
    connection_signature,
)
from .catalog_metadata import FLAGS, MODEL_TYPES, levels
from .credentials import seal
from .discovery import listing, preview_models, sync_models
from .discovery_http import DiscoveryError, ERRORS
from .identity import ICONS
from .model_catalog import describe_model, ready
from .models import Account, LanguageModel, ModelConnection
from .permissions import IsPortalAdmin
from .provider_registry import PRESETS
from .probing import check_non_chat
from .reasoning_contracts import WIRE
from .serializers import ModelSerializer
from . import pricing
from .thinking import POLICIES


from .admin_common import audit, selected, page, ids
from .billing_reports import number_param
from . import billing


CONNECTION_FIELDS = (
    "name",
    "base_url",
    "preset",
    "discovery_type",
    "auth_method",
    "api_key_env",
    "registry_provider",
    "custom_auth_header",
    "enabled",
    "streaming_enabled",
)


def connection_info(conn):
    return {
        **{k: getattr(conn, k) for k in CONNECTION_FIELDS},
        "id": conn.pk,
        "has_key": bool(conn.encrypted_key or conn.api_key_env),
        "version": connection_signature(conn),
        "sync": conn.sync_result,
        "last_sync": conn.last_synced_at,
        "sync_error": ERRORS.get(conn.sync_result.get("code")),
        "count": conn.model_count,
    }


def card(model, serializer=None):
    runtime = runtime_model(model)
    return {
        **(serializer or ModelSerializer()).to_representation(runtime),
        **describe_model(model, runtime),
        "ready": ready(runtime),
        "can_chat": runtime.can_chat,
        "change": getattr(model, "sync_change", None),
        "overridden": bool(
            model.metadata_overrides
            or model.capability_overrides
            or model.reasoning_overrides
            or model.canonical_model
        ),
    }


def cards(models):
    serializer = ModelSerializer()
    return [card(m, serializer) for m in models]


def editor(model):
    data = current_catalog(model)
    return {
        **card(model),
        **{
            k: str(getattr(model, k)) if getattr(model, k) is not None else None
            for k in ("pricing_currency", "markup_percent", *pricing.USD_FIELDS)
        },
        "groups": list(model.allowed_groups.values_list("pk", flat=True)),
        "check_version": connection_signature(model.connection)
        if model.connection_id
        else "",
        "check_available": bool(model.connection_id)
        and model.connection.enabled
        and model.connection.discovery_type != "anthropic"
        and not model.missing_since
        and runtime_model(model).model_type in ("embedding", "moderation"),
        "metadata": model.metadata_overrides,
        "flags": model.capability_overrides,
        "reasoning": model.reasoning_overrides,
        "canonical_model": model.canonical_model,
        "canonical_provider": model.canonical_provider,
        "context_window": model.context_window,
        "max_output_tokens": model.max_output_tokens,
        "adaptive_min_output": model.adaptive_min_output,
        "tokenizer_name": model.tokenizer_name,
        "output_parameter": model.output_parameter,
        "stream_usage_option": model.stream_usage_option,
        "framing_tokens": model.framing_tokens,
        "reasoning_policy": model.reasoning_policy,
        "auto_thinking": model.auto_thinking,
        "default_for_new_accounts": model.default_for_new_accounts,
        "evidence": capability_details(model),
        "detected": {
            **data.get("registry", {}),
            **data.get("provider", {}),
            "name": data.get("name"),
        },
        "accounts": list(model.allowed_accounts.values("id", "user__username")),
    }


@sensitive_variables()
def configure(data, conn):
    if not isinstance(data, dict):
        raise ValidationError("تنظیمات نامعتبر است.")
    old_base, old_env = conn.base_url, conn.api_key_env
    old_scope = connection_signature(conn)
    for field in CONNECTION_FIELDS:
        if field in data:
            value = data[field]
            if type(value) is not type(getattr(conn, field)):
                raise ValidationError("نوع تنظیم اتصال نامعتبر است.")
            setattr(conn, field, value)
    if conn.preset and conn.preset not in PRESETS:
        raise ValidationError("سرویس ناشناخته است.")
    conn.base_url = normalize(conn.base_url, conn.discovery_type)
    secret = data.get("api_key", "")
    if not isinstance(secret, str):
        raise ValidationError("کلید معتبر نیست.")
    event = ""
    if secret and any(
        secret in str(data.get(field, "")) for field in CONNECTION_FIELDS
    ):
        raise ValidationError("کلید را فقط در کادر مخصوص وارد کنید.")
    if data.get("remove_key") is True:
        conn.encrypted_key = conn.api_key_env = ""
        event = "حذف کلید"
    elif secret:
        conn.encrypted_key = seal(conn, secret)
        conn.api_key_env = ""
        event = "ثبت یا جایگزینی کلید"
    elif old_env != conn.api_key_env:
        conn.encrypted_key = ""
        event = "تغییر ارجاع کلید"
    elif conn.pk and old_base != conn.base_url and (old_env or conn.encrypted_key):
        raise ValidationError("برای تغییر مقصد ابتدا کلید را حذف یا جایگزین کنید.")
    if event:
        conn.credential_version += 1
        conn.auth_detection = {}
    if conn.pk and connection_signature(conn) != old_scope:
        conn.sync_result = {}
        conn.last_synced_at = None
    conn.full_clean()
    return event


class ModelInput(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    model_id = serializers.CharField(max_length=150)
    enabled = serializers.BooleanField()
    default_for_new_accounts = serializers.BooleanField(required=False)
    context_window = serializers.IntegerField(
        min_value=1, max_value=2147483647, required=False
    )
    max_output_tokens = serializers.IntegerField(
        min_value=1, max_value=2147483647, required=False
    )
    adaptive_min_output = serializers.IntegerField(
        min_value=1, max_value=2147483647, allow_null=True, required=False
    )
    tokenizer_name = serializers.SlugField(
        max_length=50, required=False, allow_blank=True
    )
    output_parameter = serializers.ChoiceField(
        choices=LanguageModel._meta.get_field("output_parameter").choices,
        required=False,
    )
    stream_usage_option = serializers.BooleanField(required=False)
    framing_tokens = serializers.IntegerField(
        min_value=32, max_value=4096, required=False
    )
    reasoning_policy = serializers.ChoiceField(choices=POLICIES, required=False)
    auto_thinking = serializers.BooleanField(required=False)
    pricing_currency = serializers.ChoiceField(choices=["IRT", "USD"], required=False)
    input_price_per_million_usd = serializers.DecimalField(
        max_digits=18, decimal_places=8, min_value=0, required=False
    )
    cached_input_price_per_million_usd = serializers.DecimalField(
        max_digits=18, decimal_places=8, min_value=0, required=False, allow_null=True
    )
    output_price_per_million_usd = serializers.DecimalField(
        max_digits=18, decimal_places=8, min_value=0, required=False
    )
    markup_percent = serializers.DecimalField(
        max_digits=7, decimal_places=3, min_value=0, max_value=1000, required=False
    )
    input_price_per_million_rial = serializers.IntegerField(
        min_value=0, max_value=10**12, allow_null=True, required=False
    )
    cached_input_price_per_million_rial = serializers.IntegerField(
        min_value=0, max_value=10**12, allow_null=True, required=False
    )
    output_price_per_million_rial = serializers.IntegerField(
        min_value=0, max_value=10**12, allow_null=True, required=False
    )
    canonical_provider = serializers.SlugField(
        max_length=100, allow_blank=True, required=False
    )
    canonical_model = serializers.CharField(
        max_length=200, allow_blank=True, required=False
    )
    metadata = serializers.DictField(required=False)
    flags = serializers.DictField(required=False)
    reasoning = serializers.DictField(required=False)
    add_accounts = ids(required=False)
    remove_accounts = ids(required=False)
    groups = ids(required=False)
    input_toman = serializers.DecimalField(
        max_digits=13, decimal_places=1, min_value=0, required=False, allow_null=True
    )
    cached_input_toman = serializers.DecimalField(
        max_digits=13, decimal_places=1, min_value=0, required=False, allow_null=True
    )
    output_toman = serializers.DecimalField(
        max_digits=13, decimal_places=1, min_value=0, required=False, allow_null=True
    )
    reset = serializers.BooleanField(required=False)

    def validate(self, attrs):
        for side in pricing.SIDES:
            key = side + "_toman"
            target = side + "_price_per_million_rial"
            if key in attrs:
                if target in attrs:
                    raise serializers.ValidationError("واحد تکراری")
                value = attrs.pop(key)
                attrs[target] = (
                    billing.rial(value, billing.MAX_PRICE)
                    if value is not None
                    else None
                )
        return attrs

    def validate_metadata(self, data):
        for k, v in data.items():
            if (
                k in ("organization", "family", "developer")
                and isinstance(v, str)
                and v.isprintable()
                and 0 < len(v) <= 100
            ):
                continue
            if k == "logo_key" and isinstance(v, str) and v in ICONS:
                continue
            if k == "model_type" and v in MODEL_TYPES:
                continue
            if (
                k in ("input_modalities", "output_modalities")
                and levels(v)
                and set(v) <= set(("text", "image", "audio", "video", "pdf", "file"))
            ):
                continue
            raise serializers.ValidationError("مشخصات مدل معتبر نیست.")
        return data


def publishable(model):
    if pricing.PriceBook().quote(model).status == "overflow":
        raise ValidationError("تعرفه تبدیل‌شده بیش از سقف مجاز است.")
    if model.enabled and not ready(runtime_model(model), configured=True):
        raise ValidationError(
            "انتشار به اتصال فعال، مدل گفتگویی قابل استفاده و هر دو تعرفه نیاز دارد."
        )


def change_model(user, conn, body):
    if not isinstance(body.get("model"), dict):
        raise ValidationError("ورودی مدل نامعتبر است.")
    form = ModelInput(data=body.get("model"))
    if not form.is_valid():
        raise ValidationError("ورودی نامعتبر است. " + "، ".join(form.errors))
    data = form.validated_data
    mid = body.get("model_pk")
    model = (
        get_object_or_404(
            LanguageModel.objects.select_for_update().filter(connection=conn), pk=mid
        )
        if mid
        else LanguageModel(
            connection=conn,
            provider="openai",
            auto_thinking=True,
            enabled=False,
            output_parameter="max_completion_tokens"
            if conn.discovery_type == "openai"
            else "max_tokens",
        )
    )
    if mid and model.model_id != data["model_id"]:
        raise ValidationError("شناسهٔ مسیر موجود قابل تغییر نیست. مدل دیگری اضافه کنید.")
    currency = data.get("pricing_currency", model.pricing_currency)
    usd, fixed = pricing.USD_FIELDS, pricing.FIXED_FIELDS
    if currency == "USD":
        if any(k in data for k in fixed):
            raise ValidationError("برای تعرفه شناور فقط قیمت دلاری وارد کنید.")
        data.update(dict.fromkeys(fixed))
    else:
        if any(k in data for k in (*usd, "markup_percent")):
            raise ValidationError("برای تعرفه ثابت فقط قیمت تومانی وارد کنید.")
        data.update(dict.fromkeys(usd), markup_percent=0)
    unit = "usd" if currency == "USD" else "rial"
    if model.pricing_currency != currency and any(
        data.get(f"{side}_price_per_million_{unit}") is None
        for side in pricing.REQUIRED_SIDES
    ):
        raise ValidationError("هر دو قیمت حالت جدید را وارد کنید.")
    changes = ["ویرایش مدل" if mid else "ایجاد مدل"]
    if any(
        key in data and data[key] != getattr(model, key)
        for key in pricing.TARIFF_FIELDS
    ):
        changes.append("تغییر تعرفه")
    if model.enabled != data["enabled"]:
        changes.append("انتشار" if data["enabled"] else "توقف انتشار")
    groups = data.pop("groups", None)
    add, remove = data.pop("add_accounts", []), data.pop("remove_accounts", [])
    model.metadata_overrides = data.pop("metadata", model.metadata_overrides)
    model.capability_overrides = data.pop("flags", model.capability_overrides)
    model.reasoning_overrides = data.pop("reasoning", model.reasoning_overrides)
    reset = data.pop("reset", False)
    for k, v in data.items():
        setattr(model, k, v)
    if reset:
        (
            model.capability_overrides,
            model.metadata_overrides,
            model.reasoning_overrides,
        ) = {}, {}, {}
        model.auto_thinking = True
        model.canonical_model = model.canonical_provider = ""
        model.provider_output_limit = None
        model.name = model.discovery_data.get("name") or model.name
        if model.discovery_data:
            model.discovery_data["managed_name"] = True
    model.capability_reviewed_at = timezone.now()
    model.full_clean()
    publishable(model)
    model.save()
    if groups is not None:
        model.allowed_groups.set(selected(Group.objects, groups))
    if add:
        model.allowed_accounts.add(*selected(Account.objects, add))
    if remove:
        model.allowed_accounts.remove(*remove)
    if add or remove or groups is not None:
        changes.append("تنظیم دسترسی")
    audit(user, model, "، ".join(changes), not mid)
    return {"id": model.pk}


@method_decorator(never_cache, name="dispatch")
class ProviderAdmin(APIView):
    permission_classes = [IsPortalAdmin]
    parser_classes = [JSONParser]

    def get(self, request):
        params = request.query_params
        if "catalog" in params:
            rows = LanguageModel.objects.select_related("connection").order_by(
                "name", "pk"
            )
            if q := params.get("q", "").strip()[:150]:
                rows = rows.filter(
                    Q(name__icontains=q)
                    | Q(model_id__icontains=q)
                    | Q(connection__name__icontains=q)
                )
            if connection := number_param(params, "provider"):
                rows = rows.filter(connection_id=connection)
            if params.get("provider_type") == "demo":
                rows = rows.filter(provider="demo")
            if params.get("status") in ("enabled", "disabled"):
                rows = rows.filter(enabled=params["status"] == "enabled")
            if params.get("status") == "unpriced":
                rows = rows.filter(pk__in=pricing.unavailable_ids(rows))
            if params.get("status") == "missing":
                rows = rows.filter(missing_since__isnull=False)
            if flag := params.get("flag"):
                if flag not in FLAGS:
                    return Response(status=400)
                # The effective value includes scoped probes and manual overrides.
                # Resolve in batches, never fetch a separate connection for each model.
                keys = [
                    m.pk
                    for m in rows.iterator(chunk_size=200)
                    if runtime_model(m).catalog_facts.get(flag) is True
                ]
                rows = rows.filter(pk__in=keys)
            serializer = ModelSerializer()
            return Response(page(rows, params, lambda m: card(m, serializer)))
        if "accounts" in params:
            rows = Account.objects.filter(
                user__username__icontains=params["accounts"]
            ).order_by("user__username")
            return Response(list(rows.values("id", "user__username")[:40]))
        for key in ("connection", "model"):
            if key in params and (not params[key].isdecimal() or len(params[key]) > 18):
                return Response(status=400)
        if "model" in params:
            return Response(
                editor(
                    get_object_or_404(
                        LanguageModel.objects.select_related("connection"),
                        pk=params["model"],
                    )
                )
            )
        if "connection" in params:
            conn = get_object_or_404(ModelConnection, pk=params["connection"])
            return Response(
                {
                    "models": cards(conn.models.order_by("name", "pk")),
                    "history": list(
                        conn.sync_history.order_by("-pk").values(
                            "started_at", "summary"
                        )[:10]
                    ),
                }
            )
        return Response(
            {
                "connections": [
                    connection_info(c)
                    for c in ModelConnection.objects.annotate(
                        model_count=Count("models")
                    ).order_by("name")
                ],
                "presets": list(PRESETS.values()),
                "icons": sorted(ICONS),
                "flags": FLAGS,
                "types": MODEL_TYPES,
                "kinds": dict(
                    ModelConnection._meta.get_field("discovery_type").choices
                ),
                "auth": dict(ModelConnection._meta.get_field("auth_method").choices),
                "wires": list(WIRE),
                "policies": dict(POLICIES),
            }
        )

    @sensitive_variables()
    def post(self, request):
        try:
            return Response(self.perform(request.user, request.data))
        except DiscoveryError as exc:
            detail = (
                "دسترسی سرویس رد شد."
                if exc.status == 403
                else ERRORS["unavailable"]
                if exc.status and exc.status >= 500
                else str(exc)
            )
            if isinstance(request.data, dict) and request.data.get("action") == "probe":
                detail = "آزمون سرویس موفق نبود. کد خطا " + exc.code
            return Response(
                {"detail": detail, "code": exc.code, "http_status": exc.status},
                status=400,
            )
        except ValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=400)
        except ProtectedError:
            return Response(
                {"detail": "به دلیل وابستگی مدل یا سابقهٔ استفاده، حذف مجاز نیست."},
                status=409,
            )
        except IntegrityError:
            return Response(
                {"detail": "نام اتصال یا شناسهٔ مدل تکراری است."}, status=409
            )

    def perform(self, user, body):
        if not isinstance(body, dict):
            raise ValidationError("درخواست نامعتبر است.")
        action, pk = body.get("action"), body.get("id")
        for key in ("id", "model_pk"):
            if body.get(key) is not None and (
                type(body[key]) is not int or not 1 <= body[key] < 2**63
            ):
                raise ValidationError("شناسه نامعتبر است.")
        if action == "delete_model" and body.get("confirm") is True:
            with transaction.atomic():
                model = get_object_or_404(
                    LanguageModel.objects.select_for_update(),
                    pk=body.get("model_pk"),
                    connection_id=pk,
                )
                if model.enabled or model.model_id != body.get("model_id"):
                    raise ValidationError(
                        "فقط مدل غیرفعال با شناسهٔ مطابق قابل حذف است."
                    )
                audit(user, model, "حذف مدل", deleted=True)
                model.delete()
                return {"deleted": True}
        if action == "publish_catalog" and body.get("confirm") is True:
            with transaction.atomic():
                return publish(user, LanguageModel.objects.all(), body)
        if action == "model" and pk is None and body.get("model_pk"):
            with transaction.atomic():
                return change_model(user, None, body)
        if not pk and action not in ("preview", "test", "save"):
            raise ValidationError("ابتدا اتصال را ذخیره کنید.")
        if action == "probe":
            model = get_object_or_404(
                LanguageModel.objects.select_related("connection"),
                connection_id=pk,
                pk=body.get("model_pk"),
            )
            if connection_signature(model.connection) != body.get("version"):
                raise DiscoveryError("changed")
            check_non_chat(model, body.get("kind"), body.get("consent"))
            audit(user, model, "آزمون سازگاری مدل غیرگفتگویی")
            return {"accepted": True}
        if action == "sync":
            conn = get_object_or_404(ModelConnection, pk=pk)
            result = sync_models(conn.pk)
            audit(user, conn, "همگام‌سازی فهرست مدل‌ها")
            return result
        if action in ("preview", "test", "check"):
            conn = (
                get_object_or_404(ModelConnection, pk=pk)
                if pk
                else ModelConnection(api_key_env="")
            )
            if action == "check":
                model = get_object_or_404(conn.models, pk=body.get("model_pk"))
                entries, errors, _, _ = listing(conn)
                return {"listed": model.model_id in entries, "partial": bool(errors)}
            if pk and body.get("version") != connection_signature(conn):
                raise DiscoveryError("changed")
            configure(body.get("config"), conn)
            if action == "test":
                entries, errors, _, _ = listing(conn)
                return {"count": len(entries), "errors": len(errors)}
            summary, rows = preview_models(conn)
            return {"summary": summary, "models": cards(rows)}
        with transaction.atomic():
            conn = (
                get_object_or_404(ModelConnection.objects.select_for_update(), pk=pk)
                if pk
                else ModelConnection(api_key_env="")
            )
            if (
                action == "delete"
                and pk
                and body.get("confirm") is True
                and body.get("version") == connection_signature(conn)
                and body.get("name") == conn.name
            ):
                audit(user, conn, "حذف اتصال", deleted=True)
                conn.delete()
                return {"deleted": True}
            if action == "save":
                if pk and body.get("version") != connection_signature(conn):
                    raise DiscoveryError("changed")
                event = configure(body.get("config"), conn)
                conn.save()
                audit(user, conn, event or "تنظیم اتصال", not pk)
                return {"id": conn.pk}
            if action == "model":
                return change_model(user, conn, body)
            if action == "publish":
                return publish(user, conn.models, body)
        raise ValidationError("عملیات نامعتبر است.")


def publish(user, rows, body):
    ids = body.get("models")
    enabled = body.get("enabled")
    if (
        type(enabled) is not bool
        or not isinstance(ids, list)
        or not ids
        or not all(type(i) is int and 0 < i < 2**63 for i in ids)
    ):
        raise ValidationError("انتخاب مدل‌ها معتبر نیست.")
    models = selected(
        rows.select_related("connection").select_for_update(of=("self",)), ids
    )
    for model in models:
        model.enabled = enabled
        publishable(model)
    rows.filter(pk__in=ids).update(enabled=enabled)
    for model in models:
        audit(user, model, "انتشار مدل" if enabled else "توقف انتشار مدل")
    return {"count": len(models)}
