"""Session-authenticated provider workspace. Never serialize a connection model wholesale."""

from django.contrib.admin.models import LogEntry, ADDITION, CHANGE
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


def audit(user, obj, message, created=False):
    LogEntry.objects.log_actions(
        user_id=user.pk,
        queryset=[obj],
        action_flag=ADDITION if created else CHANGE,
        change_message=message,
    )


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
        "check_version": connection_signature(model.connection),
        "check_available": model.connection.enabled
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
    input_price_per_million_rial = serializers.IntegerField(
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
    add_accounts = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False
    )
    remove_accounts = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False
    )
    reset = serializers.BooleanField(required=False)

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
    if model.enabled and not ready(runtime_model(model)):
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
        get_object_or_404(conn.models.select_for_update(), pk=mid)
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
    if add:
        model.allowed_accounts.add(*Account.objects.filter(pk__in=add))
    if remove:
        model.allowed_accounts.remove(*remove)
    audit(user, model, "تنظیم مدل، انتشار، تعرفه و دسترسی", not mid)
    return {"id": model.pk}


@method_decorator(never_cache, name="dispatch")
class ProviderAdmin(APIView):
    permission_classes = [IsPortalAdmin]
    parser_classes = [JSONParser]

    def get(self, request):
        params = request.query_params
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
                        connection__isnull=False,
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
            return sync_models(get_object_or_404(ModelConnection, pk=pk).pk)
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
                ids = body.get("models")
                enabled = body.get("enabled")
                if (
                    type(enabled) is not bool
                    or not isinstance(ids, list)
                    or not ids
                    or not all(type(i) is int for i in ids)
                ):
                    raise ValidationError("انتخاب مدل‌ها معتبر نیست.")
                models = list(conn.models.select_for_update().filter(pk__in=ids))
                if len(models) != len(set(ids)):
                    raise ValidationError("انتخاب مدل‌ها تغییر کرده است.")
                for model in models:
                    model.enabled = enabled
                    publishable(model)
                conn.models.filter(pk__in=ids).update(enabled=enabled)
                audit(
                    user,
                    conn,
                    ("انتشار" if enabled else "توقف انتشار") + f" {len(models)} مدل",
                )
                return {"count": len(models)}
        raise ValidationError("عملیات نامعتبر است.")
