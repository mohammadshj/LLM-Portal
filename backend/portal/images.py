"""Private, owner-scoped chat images. Only normalized pixels leave this module."""

import base64
import logging
from datetime import timedelta
from io import BytesIO

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.db.models.signals import post_delete
from django.dispatch import receiver
from django.utils import timezone
from PIL import Image, ImageOps
from rest_framework.exceptions import ValidationError

from .model_catalog import ready
from .models import ChatImage, MessageImage

logger = logging.getLogger(__name__)
FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
MAX_CONTEXT_IMAGES = 12


def cutoff():
    return timezone.now() - timedelta(hours=settings.VISION_UPLOAD_HOURS)


def accepts_images(model):
    facts = model.catalog_facts
    return (
        model.provider == "openai"
        and ready(model)
        and facts.get("image_input") is not False
        and facts.get("vision") is not False
        and (facts.get("vision") is True or facts.get("image_input") is True)
    )


def require_vision(model):
    if not accepts_images(model):
        raise ValidationError(
            "برای ارسال تصویر یا ادامهٔ این گفتگو، مدلی با پشتیبانی از ورودی تصویر انتخاب کنید."
        )


def sanitize(upload):
    if not 0 < upload.size <= settings.VISION_MAX_BYTES:
        raise ValidationError("حجم تصویر بیش از حد مجاز است یا فایل خالی است.")
    try:
        # Only invoke these three decoders. Verify the container and fully decode
        # on a fresh handle before writing a new file without metadata.
        with Image.open(upload, formats=list(FORMATS)) as probe:
            fmt = probe.format
            if (
                max(probe.size) > settings.VISION_MAX_EDGE
                or probe.width * probe.height > settings.VISION_MAX_PIXELS
            ):
                raise ValidationError("ابعاد تصویر بیشتر از حد مجاز است.")
            if getattr(probe, "is_animated", False):
                raise ValidationError("تصویر متحرک پشتیبانی نمی‌شود.")
            probe.verify()
        upload.seek(0)
        with Image.open(upload, formats=list(FORMATS)) as source:
            source.load()
            pixels = ImageOps.exif_transpose(source)
            if fmt == "JPEG":
                pixels = pixels.convert("RGB")
            elif pixels.mode not in ("L", "RGB", "RGBA", "I;16"):
                pixels = pixels.convert("RGBA")
            elif "transparency" in pixels.info:
                pixels = pixels.convert("RGBA")
            pixels.info.clear()
            output = BytesIO()
            pixels.save(output, format=fmt, quality=95, lossless=True)
    except ValidationError:
        raise
    except Exception:
        # Decoder errors can contain private metadata and file names.
        raise ValidationError(
            "تصویر سالم با قالب JPEG، PNG یا WebP انتخاب کنید."
        ) from None
    if output.tell() > settings.VISION_MAX_BYTES:
        raise ValidationError("حجم تصویر پس از پردازش بیش از حد مجاز است.")
    return ChatImage(
        mime=FORMATS[fmt], width=pixels.width, height=pixels.height, size=output.tell()
    ), output.getvalue()


def metadata(image):
    return {
        "id": str(image.pk),
        "width": image.width,
        "height": image.height,
        "size": image.size,
        "mime": image.mime,
    }


@receiver(post_delete, sender=ChatImage)
def delete_file(sender, instance, using, **kwargs):
    storage, name = instance.file.storage, instance.file.name
    if name:

        def remove():
            try:
                storage.delete(name)
            except Exception:
                logger.warning("chat_image_delete_deferred")

        transaction.on_commit(remove, using=using)


def resolve_images(user, chat, ids, edit_of, estimate):
    if ids is None and edit_of:
        ids = list(
            MessageImage.objects.filter(
                message_id=edit_of, message__conversation=chat
            ).values_list("image_id", flat=True)
        )
    if not ids:
        return []
    if len(ids) > settings.VISION_MAX_IMAGES or len(set(ids)) != len(ids):
        raise ValidationError("تعداد تصاویر بیش از حد مجاز است یا تصویر تکراری است.")
    permitted = Q(conversation=None, created_at__gte=cutoff())
    if chat:
        permitted |= Q(conversation=chat)
    query = ChatImage.objects.filter(permitted, owner=user, pk__in=ids)
    if not estimate:
        query = query.select_for_update()
    rows = query.in_bulk()
    if len(rows) != len(ids):
        raise ValidationError(
            "تصویر در دسترس نیست یا زمان بارگذاری آن گذشته است. آن را دوباره انتخاب کنید."
        )
    return [rows[pk] for pk in ids]


def bind_images(turn, images):
    if not images:
        return
    ChatImage.objects.filter(pk__in=[i.pk for i in images], conversation=None).update(
        conversation=turn.conversation
    )
    MessageImage.objects.bulk_create(
        [MessageImage(message=turn, image=i, position=n) for n, i in enumerate(images)]
    )


def history_images(chat, history_ids):
    result = {}
    if history_ids:
        links = MessageImage.objects.filter(
            message_id__in=history_ids,
            image__conversation=chat,
            image__owner_id=chat.user_id,
        ).select_related("image")
        for link in links:
            result.setdefault(link.message_id, []).append(link.image)
    return result


def provider_messages(messages):
    """Expand private files only at the provider boundary, outside DB locks."""
    result = []
    for msg in messages:
        if not msg.get("images"):
            result.append(msg)
            continue
        parts = [{"type": "text", "text": msg["content"]}] if msg["content"] else []
        for image in msg["images"]:
            with image.file.storage.open(image.file.name, "rb") as f:
                data = f.read(image.size + 1)
            if len(data) != image.size:
                raise OSError("image unavailable")
            uri = (
                "data:"
                + image.mime
                + ";base64,"
                + base64.b64encode(data).decode("ascii")
            )
            parts.append({"type": "image_url", "image_url": {"url": uri}})
        result.append({"role": "user", "content": parts})
    return result
