from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from ..admin_common import ManagementView, page, audit, checked
from ..billing_reports import export, number_param, summation
from ..models import APIKey, GatewaySettings
from ..permissions import IsPortalAdmin
from . import reports
from .accounting import available
from .auth import reveal
from .management import change, Policy
from .public import info
from .routing import eligible


def settings(config):
    return {
        name: getattr(config, name)
        for name in (
            "enabled",
            "base_url",
            "warning_days",
            "default_days",
            "max_days",
            "rpm",
            "tpm",
            "concurrency",
            "limit_rial",
        )
    }


def describe(key):
    return dict(
        info(key),
        id=key.pk,
        revealed=bool(key.revealed_at),
        last_used_at=key.last_used_at,
        held_rial=key.held_rial,
        spent_rial=key.spent_rial,
        request_count=key.request_count,
        tokens=key.tokens,
    )


def annotated(query):
    return query.select_related("user").annotate(
        request_count=Count("requests", filter=Q(requests__endpoint=reports.CHAT)),
        tokens=summation("requests__total_tokens"),
    )


def admin_key(key):
    return dict(
        describe(key),
        user=key.user_id,
        username=key.user.username,
        description=key.description,
        models=[m.pk for m in key.allowed_models.all()],
        restricted=key.restricted,
        enabled=key.enabled,
        suspended=key.suspended,
        networks=key.networks,
        version=key.version,
    )


def choices(user):
    return [dict(id=m.pk, name=m.name, public_id=m.public_id) for m in eligible(user)]


class Keys(ManagementView):
    def read(self, actor, params, pk=None):
        config = GatewaySettings.current()
        if pk:
            key = get_object_or_404(annotated(APIKey.objects), pk=pk)
            return dict(
                key=admin_key(key),
                **page(
                    key.history.order_by("-pk").values(
                        "action", "actor__username", "created_at", "changes"
                    ),
                    params,
                ),
            )
        query = APIKey.objects.all()
        if search := params.get("q", "")[:100]:
            query = query.filter(
                Q(name__icontains=search)
                | Q(user__username__icontains=search)
                | Q(public_id__istartswith=search)
            )
        if uid := number_param(params, "user"):
            query = query.filter(user_id=uid)
        if model := number_param(params, "model"):
            query = query.filter(Q(restricted=False) | Q(allowed_models=model)).filter(
                Q(user__is_superuser=True)
                | Q(user__account__allowed_models=model)
                | Q(user__groups__portal_models=model)
            )
            query = APIKey.objects.filter(pk__in=query.values("pk"))
        states = reports.key_states(config.warning_days)
        if params.get("status") in states:
            query = query.filter(states[params["status"]])
        query = reports.period(query, params, "expires_at")
        order = params.get("sort", "-created_at")
        if order.lstrip("-") not in {
            "created_at",
            "expires_at",
            "spent_rial",
            "last_used_at",
            "name",
        } or order.startswith("--"):
            order = "-created_at"
        query = (
            annotated(query).prefetch_related("allowed_models").order_by(order, "pk")
        )
        return dict(config=settings(config), **page(query, params, admin_key))

    def write(self, actor, body, pk=None):
        return {"id": change(actor, body, pk).pk}


class Choices(ManagementView):
    def read(self, actor, params, pk):
        return {"models": choices(get_object_or_404(get_user_model(), pk=pk))}


class Configuration(ManagementView):
    def read(self, actor, params):
        config = GatewaySettings.current()
        return dict(
            settings(config),
            max_bytes=config.max_bytes,
            max_messages=config.max_messages,
            timeout=config.timeout,
            retention_days=config.retention_days,
        )

    @transaction.atomic
    def write(self, actor, body):
        config, created = GatewaySettings.objects.select_for_update().get_or_create(
            pk=1
        )
        values = checked(Policy, body)
        for field, value in values.items():
            setattr(config, field, value)
        config.full_clean()
        config.save()
        audit(actor, config, "تنظیمات درگاه API", created)
        return self.read(actor, {})


@never_cache
@api_view(["GET"])
@permission_classes([IsPortalAdmin])
def dashboard(request):
    params = request.query_params
    if params.get("export") == "csv":
        rows, _, _ = reports.filtered(params)
        rows = (
            rows.filter(endpoint=reports.CHAT)
            .order_by("-started_at")
            .values(*reports.ADMIN_COLUMNS)
        )
        return export(rows, reports.ADMIN_COLUMNS, request)
    return Response(reports.dashboard(params, GatewaySettings.current().warning_days))


@never_cache
@api_view(["GET"])
def mine(request, pk=None):
    user = request.user
    params = request.query_params
    keys = annotated(user.api_keys).order_by("-created_at")
    if pk is None:
        return Response(
            dict(
                config=settings(GatewaySettings.current()),
                **page(keys, params, describe),
            )
        )
    key = get_object_or_404(keys, pk=pk)
    rows = reports.period(key.requests.filter(endpoint=reports.CHAT), params)
    return Response(
        dict(
            key=describe(key),
            balance=available(key, user.account),
            models=[m.public_id for m in eligible(user, key)],
            summary=reports.usage(rows),
            **page(rows.order_by("-started_at", "pk").values(*reports.COLUMNS), params),
        )
    )


@never_cache
@api_view(["POST"])
def handoff(request, pk):
    return Response({"token": reveal(request.user, pk)})
