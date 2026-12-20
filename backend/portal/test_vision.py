"""Private image lifecycle and actual Chat Completions wire format."""

import base64
import json
from datetime import timedelta
from io import BytesIO
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from .billing import change_credit
from .models import ChatImage, Conversation, LanguageModel, ModelConnection
from .test_connections import success, upstream


def pixels(fmt="PNG"):
    buf = BytesIO()
    exif = Image.Exif()
    exif[270] = "private metadata"
    exif[274] = 6
    Image.new("RGB", (30, 20), "red").save(buf, fmt, exif=exif)
    return buf.getvalue()


class VisionTests(TestCase):
    def setUp(self):
        media = TemporaryDirectory()
        self.addCleanup(media.cleanup)
        self.enterContext(self.settings(MEDIA_ROOT=media.name))
        self.user = get_user_model().objects.create_user("viewer")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.connection = ModelConnection.objects.create(
            name="local", base_url="https://models.example/v1", api_key_env=""
        )
        self.model = LanguageModel.objects.create(
            name="test",
            model_id="fixture",
            provider="openai",
            connection=self.connection,
            capability_overrides={"vision": True},
            input_price_per_million_rial=1000000,
            output_price_per_million_rial=1000000,
            context_window=32000,
        )
        self.user.account.allowed_models.add(self.model)
        change_credit(self.user.pk, "grant", 1000000, "images", "test")
        self.chat = Conversation.objects.create(user=self.user, title="images")
        self.url = f"/api/conversations/{self.chat.pk}/"
        self.calls = []

        def handler(req):
            self.calls.append(json.loads(req.content)["messages"])
            return success("answer")

        self.enterContext(upstream(handler))

    def upload(self, data=None):
        file = SimpleUploadedFile(
            "private.png", pixels() if data is None else data, content_type="image/png"
        )
        return self.client.post(
            "/api/images/",
            {"image": file, "model_ids": [self.model.pk]},
            format="multipart",
        )

    def stage(self, fmt="PNG"):
        result = self.upload(pixels(fmt))
        self.assertEqual(result.status_code, 201, result.data)
        return result.data["id"]

    def send(self, content="", **fields):
        return self.client.post(
            self.url,
            {"content": content, "model_ids": [self.model.pk], **fields},
            format="json",
        )

    def test_multiple_history_revisions_and_reported_billing(self):
        ids = [self.stage(fmt) for fmt in ("JPEG", "PNG", "WEBP")]
        sent = self.send("question", image_ids=ids)
        self.assertEqual(sent.status_code, 200, sent.data)
        turn, reply = sent.data["messages"]
        self.assertEqual([i["id"] for i in turn["images"]], ids)
        self.assertEqual(
            (reply["input_tokens"], reply["output_tokens"], reply["cost_rial"]),
            (10, 20, 30),
        )
        self.user.account.refresh_from_db()
        self.assertEqual(self.user.account.credit_reserved_rial, 0)
        self.assertEqual(self.user.account.credit_used_rial, 30)
        parts = self.calls[0][0]["content"]
        self.assertEqual(parts[0], {"type": "text", "text": "question"})
        for fmt, part in zip(("jpeg", "png", "webp"), parts[1:], strict=True):
            header, data = part["image_url"]["url"].split(",")
            self.assertEqual(header, f"data:image/{fmt};base64")
            raw = base64.b64decode(data, validate=True)
            self.assertNotIn(b"private metadata", raw)
            with Image.open(BytesIO(raw)) as im:
                self.assertEqual(im.size, (20, 30))
        self.assertEqual(self.send("continue").status_code, 200)
        self.assertEqual(self.calls[-1][0]["content"], parts)
        self.assertEqual(self.calls[-1][-1]["content"], "continue")
        self.assertEqual(self.send(edit_of=turn["id"]).status_code, 200)
        self.assertEqual(self.calls[-1], [{"role": "user", "content": parts[1:]}])
        self.assertEqual(ChatImage.objects.count(), 3)
        self.assertNotIn("base64", str(self.client.get(self.url).data))

    def test_text_and_image_only_and_estimate(self):
        self.assertEqual(self.send().status_code, 400)
        self.assertEqual(self.send("hello").status_code, 200)
        self.assertEqual(self.calls[0], [{"role": "user", "content": "hello"}])
        pk = self.stage()
        estimate = self.client.post(
            self.url + "estimate/",
            {"image_ids": [pk], "model_ids": [self.model.pk]},
            format="json",
        )
        self.assertGreaterEqual(estimate.data["required_rial"], 2048)
        self.assertIsNone(ChatImage.objects.get().conversation_id)
        self.assertEqual(self.send(image_ids=[pk]).status_code, 200)
        self.assertEqual(self.calls[-1][-1]["content"][0]["type"], "image_url")

    def test_malformed_oversized_and_too_many(self):
        for raw in [b"not an image", pixels()[:45], b"", b"<svg/>"]:
            self.assertEqual(self.upload(raw).status_code, 400)
        with self.settings(VISION_MAX_PIXELS=400):
            self.assertEqual(self.upload().status_code, 400)
        with self.settings(VISION_MAX_BYTES=10):
            self.assertEqual(self.upload().status_code, 400)
        self.assertFalse(ChatImage.objects.exists())
        a, b = self.stage(), self.stage()
        with self.settings(VISION_MAX_IMAGES=1):
            self.assertEqual(self.send(image_ids=[a, b]).status_code, 400)
        self.assertEqual(self.send(image_ids=[a, a]).status_code, 400)
        with self.settings(VISION_CONTEXT_BYTES=1):
            self.assertEqual(self.send(image_ids=[a]).status_code, 400)
        self.assertFalse(self.chat.messages.exists())
        self.assertFalse(self.calls)

    def test_recheck_vision_grants_and_context(self):
        pk = self.stage()
        self.model.capability_overrides = {}
        self.model.save()
        self.assertEqual(self.upload().status_code, 400)
        self.assertEqual(self.send(image_ids=[pk]).status_code, 400)
        self.model.capability_overrides = {"image_input": True}
        self.model.save()
        self.user.account.allowed_models.clear()
        self.assertEqual(self.send(image_ids=[pk]).status_code, 403)
        self.assertEqual(self.upload().status_code, 403)
        self.user.account.allowed_models.add(self.model)
        with self.settings(VISION_IMAGE_TOKENS=33000):
            self.assertEqual(self.send(image_ids=[pk]).status_code, 400)
        self.assertEqual(self.send(image_ids=[pk]).status_code, 200)
        self.model.capability_overrides = {"image_input": False}
        self.model.save()
        self.assertEqual(self.send("followup").status_code, 400)
        self.assertEqual(len(self.calls), 1)

    def test_private_access_cross_chat_and_cascade(self):
        pk = self.stage()
        path = f"/api/images/{pk}/"
        other = get_user_model().objects.create_user("other")
        other.account.allowed_models.add(self.model)
        foreign = Conversation.objects.create(user=other, title="other")
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(path).status_code, 403)
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.delete(path).status_code, 404)
        self.assertEqual(
            self.client.post(
                f"/api/conversations/{foreign.pk}/",
                {"image_ids": [pk], "model_ids": [self.model.pk]},
                format="json",
            ).status_code,
            400,
        )
        self.client.force_authenticate(self.user)
        self.assertEqual(self.send(image_ids=[pk]).status_code, 200)
        self.assertEqual(self.client.delete(path).status_code, 404)
        self.assertIn("no-store", self.client.get(path)["Cache-Control"])
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(path).status_code, 404)
        self.client.force_authenticate(self.user)
        new = Conversation.objects.create(user=self.user, title="new")
        self.assertEqual(
            self.client.post(
                f"/api/conversations/{new.pk}/",
                {"image_ids": [pk], "model_ids": [self.model.pk]},
                format="json",
            ).status_code,
            400,
        )
        image = ChatImage.objects.get()
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(self.url).status_code, 204)
        self.assertFalse(image.file.storage.exists(image.file.name))

    def test_remove_draft_and_expiration(self):
        pk = self.stage()
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(f"/api/images/{pk}/").status_code, 204)
        pk = self.stage()
        ChatImage.objects.update(created_at=timezone.now() - timedelta(days=10))
        self.assertEqual(self.client.get(f"/api/images/{pk}/").status_code, 404)
        self.assertEqual(self.send(image_ids=[pk]).status_code, 400)
        call_command("purge_uploads")
        self.assertFalse(ChatImage.objects.exists())

    def test_sweep_limits_scope_and_preserves_live_files(self):
        import os

        from django.core.files.base import ContentFile

        self.stage()
        live = ChatImage.objects.get()
        storage = live.file.storage
        folder = live.file.name.rsplit("/", 1)[0]
        orphan = storage.save(folder + "/" + "b" * 32, ContentFile(b"test"))
        unrelated = storage.save(folder + "/unrelated", ContentFile(b"test"))
        for key in (orphan, unrelated, live.file.name):
            os.utime(storage.path(key), (1, 1))
        call_command("purge_uploads", sweep=True)
        self.assertTrue(storage.exists(unrelated))
        self.assertTrue(storage.exists(live.file.name))
        self.assertFalse(storage.exists(orphan))

    def test_compatible_routes_preserve_image_only_format(self):
        pk = self.stage("WEBP")
        for kind in ("openai", "openrouter", "gemini", "anthropic", "compatible"):
            with self.subTest(kind=kind):
                self.connection.discovery_type = kind
                self.connection.save()
                # Regenerate from the same pixels, not previous assistants' data.
                fields = (
                    {}
                    if not self.calls
                    else {
                        "edit_of": self.chat.messages.get(
                            role="user", selected_version=True
                        ).pk
                    }
                )
                result = self.send(image_ids=[pk], **fields)
                self.assertEqual(result.status_code, 200, result.data)
                self.assertEqual(result.data["messages"][-1]["status"], "completed")
                self.assertEqual(len(self.calls[-1]), 1)
                self.assertTrue(
                    self.calls[-1][0]["content"][0]["image_url"]["url"].startswith(
                        "data:image/webp;base64,"
                    )
                )

    def test_mixed_models_or_insufficient_credit_never_bind_draft(self):
        from .models import SystemSettings

        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        other = LanguageModel.objects.create(
            name="plain",
            provider="openai",
            model_id="other",
            connection=self.connection,
            input_price_per_million_rial=0,
            output_price_per_million_rial=0,
        )
        self.user.account.allowed_models.add(other)
        pk = self.stage()
        self.assertEqual(
            self.send(image_ids=[pk], model_ids=[self.model.pk, other.pk]).status_code,
            400,
        )
        self.model.input_price_per_million_rial = 1000000000
        self.model.save()
        self.assertEqual(self.send(image_ids=[pk]).status_code, 400)
        self.assertFalse(self.chat.messages.exists())
        self.assertIsNone(ChatImage.objects.get().conversation_id)
        self.assertFalse(self.calls)
