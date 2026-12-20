"""Authenticated multipart staging, private image reads and draft removal."""

import logging
from datetime import timedelta

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.views import APIView

from .capabilities import runtime_model
from .images import cutoff, metadata, require_vision, sanitize
from .model_access import require_models
from .models import Account, ChatImage
from .serializers import ImageTargets

logger = logging.getLogger(__name__)


class ImageUpload(APIView):
    parser_classes = [MultiPartParser]

    def post(self, request):
        length = request.META.get("CONTENT_LENGTH") or "0"
        if (
            not length.isdecimal()
            or len(length) > 12
            or int(length) > settings.VISION_MAX_BYTES + 65536
        ):
            raise ValidationError("حجم فایل بیش از حد مجاز است.")
        files = request.FILES.getlist("image")
        if len(files) != 1 or len(request.FILES) != 1:
            raise ValidationError("در هر بار بارگذاری یک تصویر ارسال کنید.")
        targets = ImageTargets(data=request.data)
        targets.is_valid(raise_exception=True)
        for model in require_models(request.user, targets.validated_data["model_ids"]):
            require_vision(runtime_model(model))
        image, data = sanitize(files[0])
        image.owner = request.user
        try:
            with transaction.atomic():
                Account.objects.select_for_update().get(user=request.user)
                if (
                    ChatImage.objects.filter(
                        owner=request.user, conversation=None, created_at__gte=cutoff()
                    ).count()
                    >= 3 * settings.VISION_MAX_IMAGES
                ):
                    raise ValidationError(
                        "تعداد تصاویر ارسال‌نشده زیاد است. ابتدا پیوست‌های اضافی را حذف کنید."
                    )
                image.file.save(image.pk.hex, ContentFile(data), save=False)
                image.save(force_insert=True)
        except ValidationError:
            raise
        except Exception:
            if image.file.name:
                try:
                    image.file.storage.delete(image.file.name)
                except Exception:
                    logger.warning("chat_image_delete_deferred")
            return Response({"detail": "ذخیرهٔ تصویر انجام نشد."}, status=503)
        return Response(metadata(image), status=201)


class ImageAccess(APIView):
    # Browsers request image/*, but authentication and validation errors are JSON.
    def perform_content_negotiation(self, request, force=False):
        return JSONRenderer(), "application/json"

    def get(self, request, pk):
        image = get_object_or_404(
            ChatImage.objects.filter(
                Q(conversation=None, created_at__gte=cutoff())
                | Q(
                    conversation__user=request.user,
                    conversation__created_at__gte=timezone.now() - timedelta(days=30),
                )
            ),
            pk=pk,
            owner=request.user,
        )
        try:
            with image.file.open("rb") as f:
                response = HttpResponse(f.read(), content_type=image.mime)
        except OSError:
            raise NotFound() from None
        response["Cache-Control"] = "private, no-store"
        response["Cross-Origin-Resource-Policy"] = "same-origin"
        response["X-Content-Type-Options"] = "nosniff"
        response["Content-Disposition"] = "inline"
        return response

    @transaction.atomic
    def delete(self, request, pk):
        image = get_object_or_404(
            ChatImage.objects.select_for_update(),
            pk=pk,
            owner=request.user,
            conversation=None,
        )
        image.delete()
        return Response(status=204)
