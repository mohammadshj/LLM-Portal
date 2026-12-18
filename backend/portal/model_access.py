"""Effective model grants for catalog reads and admission of new generation work."""

from django.db.models import Q
from rest_framework.exceptions import PermissionDenied

from .models import LanguageModel


def accessible_models(user):
    models = LanguageModel.objects.filter(enabled=True)
    if not user.is_superuser:
        models = models.filter(
            Q(
                pk__in=LanguageModel.objects.filter(
                    allowed_accounts__user_id=user.pk
                ).values("pk")
            )
            | Q(
                pk__in=LanguageModel.objects.filter(allowed_groups__user=user).values(
                    "pk"
                )
            )
        )
    return models.select_related("connection").order_by("pk")


def require_models(user, model_ids):
    models = list(accessible_models(user).filter(pk__in=model_ids))
    if len(models) != len(model_ids):
        raise PermissionDenied(
            {
                "code": "model_access_denied",
                "detail": "به یک یا چند مدل انتخاب‌شده دسترسی ندارید. مدل مجاز دیگری انتخاب کنید.",
            }
        )
    return models
