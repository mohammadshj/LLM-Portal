"""Operational read models and explicitly editable runtime settings."""

from decimal import Decimal

from django.contrib.admin.models import LogEntry
from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers

from . import billing
from .admin_common import ManagementView, Confirmed, checked, audit, page
from .billing_reports import metrics, number_param
from .pricing import ADMIN_FIELDS
from .models import (
    BillingPolicy,
    Conversation,
    CreditTransaction,
    LanguageModel,
    ModelConnection,
    SystemSettings,
)


class Overview(ManagementView):
    def read(self, actor, params):
        def counts(model, field="enabled"):
            return model.objects.aggregate(
                total=Count("pk"), active=Count("pk", filter=Q(**{field: True}))
            )

        return {
            "users": counts(User, "is_active"),
            "models": counts(LanguageModel),
            "providers": counts(ModelConnection),
            "chats": Conversation.objects.count(),
            "usage": CreditTransaction.objects.filter(kind="usage").aggregate(
                **metrics(True)
            ),
            "sync": list(
                ModelConnection.objects.filter(sync_started_at__isnull=False)
                .order_by("-sync_started_at")
                .values("id", "name", "last_synced_at", "sync_result__status")[:5]
            ),
        }


class SystemForm(Confirmed):
    comparison = serializers.BooleanField()
    default_credit = serializers.DecimalField(
        max_digits=16, decimal_places=1, min_value=0
    )


class System(ManagementView):
    def read(self, actor, params):
        return {
            "comparison": SystemSettings.comparison_enabled(),
            "default_credit_rial": BillingPolicy.objects.values_list(
                "default_credit_rial", flat=True
            ).first()
            or 0,
        }

    @transaction.atomic
    def write(self, actor, body):
        data = checked(SystemForm, body)
        settings, _ = SystemSettings.objects.select_for_update().get_or_create(pk=1)
        policy, _ = BillingPolicy.objects.select_for_update().get_or_create(pk=1)
        amount = billing.rial(data["default_credit"])
        if settings.enable_model_comparison != data["comparison"]:
            settings.enable_model_comparison = data["comparison"]
            settings.save()
            audit(
                actor,
                settings,
                "فعال‌سازی مقایسه" if data["comparison"] else "توقف مقایسه",
            )
        if policy.default_credit_rial != amount:
            policy.default_credit_rial = amount
            policy.save()
            audit(actor, policy, "تغییر اعتبار پیش‌فرض کاربران جدید")
        return self.read(actor, {})


class Activity(ManagementView):
    def read(self, actor, params):
        rows = LogEntry.objects.select_related("user", "content_type").order_by(
            "-action_time", "-pk"
        )
        if q := params.get("q", "")[:150]:
            rows = rows.filter(user__username__icontains=q)
        if action := number_param(params, "action", maximum=3):
            rows = rows.filter(action_flag=action)
        if target := params.get("target"):
            rows = rows.filter(content_type__model=target[:100])

        def render(e):
            # Legacy change_message may contain raw fields or serialized admin form data.
            return dict(
                id=e.pk,
                time=e.action_time,
                actor=e.user.username,
                action=e.action_flag,
                target=e.content_type.model if e.content_type else "",
                object_id=e.object_id,
                message=e.change_message[7:]
                if e.change_message.startswith("portal/")
                else "مدیریت پشتیبان Django",
            )

        return page(rows, params, render)


class Posting(ManagementView):
    def read(self, actor, params, pk):
        fields = [
            "id",
            "user_id",
            "user__username",
            "model__name",
            "model__connection__name",
            "created_by__username",
            "created_at",
            "kind",
            "operation",
            "requested_rial",
            "amount_rial",
            "balance_after_rial",
            "description",
            "refund_of_id",
            "reference",
            "request_id",
            "reply_id",
            "api_request__key_id",
            "api_request__key__name",
            "status",
            "source",
            "input_price",
            "output_price",
            "reserved_rial",
            "calculated_rial",
            "uncovered_rial",
            "input_tokens",
            "output_tokens",
            "reasoning_tokens",
            "cached_input_tokens",
            "total_tokens",
            "unsplit_tokens",
            *ADMIN_FIELDS,
        ]
        row = get_object_or_404(CreditTransaction.objects.values(*fields), pk=pk)
        return {
            k: str(v) if k in ADMIN_FIELDS and isinstance(v, Decimal) else v
            for k, v in row.items()
        }
