"""Shared admin API boundaries. Event summaries are application text, never request bodies."""

from django.contrib.admin.models import LogEntry, ADDITION, CHANGE, DELETION
from django.core.exceptions import ValidationError
from django.db import IntegrityError
from django.db.models.deletion import ProtectedError, RestrictedError
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.parsers import JSONParser
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from .billing_reports import number_param
from .permissions import IsPortalAdmin


def audit(user, obj, message, created=False, *, deleted=False):
    LogEntry.objects.log_actions(
        user_id=user.pk,
        queryset=[obj],
        action_flag=DELETION if deleted else ADDITION if created else CHANGE,
        change_message="portal/" + message,
    )


def page(rows, params, render=dict):
    index = number_param(params, "page", 1)
    size = number_param(params, "size", 25, 100)
    start = (index - 1) * size
    return {
        "results": [render(row) for row in rows[start : start + size]],
        "count": rows.count(),
        "page": index,
        "size": size,
    }


def checked(schema, body):
    form = schema(data=body)
    if not form.is_valid():
        raise ValidationError(
            " ".join(
                f"{key} — {errors[0] if isinstance(errors, list) else 'مقدار نامعتبر'}"
                for key, errors in form.errors.items()
            )
        )
    return form.validated_data


class Confirmed(serializers.Serializer):
    confirm = serializers.BooleanField()

    def validate_confirm(self, value):
        if not value:
            raise serializers.ValidationError("تأیید عملیات لازم است.")
        return value


def ids(**kwargs):
    return serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=2**63 - 1),
        max_length=10000,
        **kwargs,
    )


def selected(query, keys):
    result = list(query.filter(pk__in=keys).order_by("pk"))
    if len(result) != len(set(keys)):
        raise ValidationError("یک یا چند مورد انتخاب‌شده دیگر وجود ندارد.")
    return result


@method_decorator(never_cache, name="dispatch")
class ManagementView(APIView):
    permission_classes = [IsPortalAdmin]
    parser_classes = [JSONParser]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if "pk" in kwargs and not 0 < kwargs["pk"] < 2**63:
            raise NotFound()

    def get(self, request, **kwargs):
        if not hasattr(self, "read"):
            return self.http_method_not_allowed(request)
        return Response(self.read(request.user, request.query_params, **kwargs))

    @sensitive_variables()
    def post(self, request, **kwargs):
        if not hasattr(self, "write"):
            return self.http_method_not_allowed(request)
        try:
            if (
                not isinstance(request.data, dict)
                or request.data.get("confirm") is not True
            ):
                raise ValidationError("تأیید عملیات لازم است.")
            return Response(self.write(request.user, request.data, **kwargs))
        except ValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=400)
        except (ProtectedError, RestrictedError):
            return Response(
                {"detail": "به دلیل وجود سوابق وابسته، حذف مجاز نیست."}, status=409
            )
        except IntegrityError:
            return Response(
                {"detail": "نام تکراری است یا دادهٔ وابسته تغییر کرده است."}, status=409
            )
