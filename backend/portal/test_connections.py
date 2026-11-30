"""Connection routing uses MockTransport: no real credential or paid request."""

import json
import os
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.models import ProtectedError
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from .models import (
    SystemSettings,
    Conversation,
    LanguageModel,
    ModelConnection,
    ModelUsage,
)
from .test_providers import mock_http as upstream


def success(content="answer"):
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"content": content}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 20},
        },
    )


class ConnectionTests(TestCase):
    def setUp(self):
        self.a = ModelConnection.objects.create(
            name="service A",
            base_url="https://first.example/v1/",
            api_key_env="LLM_FIRST_API_KEY",
        )
        self.b = ModelConnection.objects.create(
            name="service B",
            base_url="https://second.example/api/v1",
            api_key_env="LLM_SECOND_API_KEY",
        )
        self.model_a = LanguageModel.objects.create(
            input_price_per_million_rial=0,
            output_price_per_million_rial=0,
            name="A",
            provider="openai",
            model_id="shared-id",
            connection=self.a,
        )
        self.model_b = LanguageModel.objects.create(
            input_price_per_million_rial=0,
            output_price_per_million_rial=0,
            name="B",
            provider="openai",
            model_id="shared-id",
            connection=self.b,
        )
        self.user = get_user_model().objects.create_user("routing")
        self.user.account.allowed_models.add(self.model_a, self.model_b)
        self.chat = Conversation.objects.create(user=self.user, title="routing")
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def send_json(self, *models):
        result = self.api.post(
            f"/api/conversations/{self.chat.pk}/",
            {"content": "hello", "model_ids": [model.pk for model in models]},
            format="json",
        )
        self.assertEqual(result.status_code, 200)
        return result.json()

    def test_admin_can_create_connection_and_attach_model(self):
        admin = get_user_model().objects.create_superuser(
            "connection-admin", password="test-password"
        )
        self.client.force_login(admin)
        self.assertEqual(
            self.client.get("/admin/portal/modelconnection/add/").status_code, 200
        )
        result = self.client.post(
            "/admin/portal/modelconnection/add/",
            {
                "name": "Admin service",
                "base_url": "https://admin.example/v1",
                "api_key_env": "LLM_ADMIN_SERVICE_API_KEY",
                "enabled": "on",
                "_save": "Save",
            },
        )
        self.assertEqual(result.status_code, 302)
        configured = ModelConnection.objects.get(name="Admin service")
        result = self.client.post(
            "/admin/portal/languagemodel/add/",
            {
                "name": "Admin model",
                "provider": "openai",
                "connection": configured.pk,
                "model_id": "new-id",
                "context_window": 8192,
                "max_output_tokens": 512,
                "thinking_contract": "none",
                "output_parameter": "max_tokens",
                "stream_usage_option": "on",
                "framing_tokens": 32,
                "reasoning_policy": "hidden",
                "enabled": "on",
                "_save": "Save",
            },
        )
        self.assertEqual(result.status_code, 302)
        self.assertEqual(
            LanguageModel.objects.get(name="Admin model").connection_id, configured.pk
        )

    def test_each_connection_uses_only_its_endpoint_and_key(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        seen = []

        def handler(request):
            payload = json.loads(request.content)
            self.assertNotIn("stream", payload)
            self.assertNotIn("stream_options", payload)
            seen.append(
                (
                    str(request.url),
                    request.headers.get("Authorization"),
                    payload["model"],
                )
            )
            return success(request.url.host)

        with (
            patch.dict(
                os.environ,
                {
                    "LLM_FIRST_API_KEY": "first-test-key",
                    "LLM_SECOND_API_KEY": "second-test-key",
                },
            ),
            upstream(handler),
        ):
            result = self.send_json(self.model_a, self.model_b)
        self.assertEqual(result["errors"], [])
        self.assertCountEqual(
            [
                (
                    row["model_id"],
                    row["content"],
                    row["input_tokens"],
                    row["output_tokens"],
                )
                for row in result["messages"]
                if row["role"] == "assistant"
            ],
            [
                (self.model_a.pk, "first.example", 10, 20),
                (self.model_b.pk, "second.example", 10, 20),
            ],
        )
        self.assertCountEqual(
            seen,
            [
                (
                    "https://first.example/v1/chat/completions",
                    "Bearer first-test-key",
                    "shared-id",
                ),
                (
                    "https://second.example/api/v1/chat/completions",
                    "Bearer second-test-key",
                    "shared-id",
                ),
            ],
        )

    def test_adaptive_limit_reaches_provider_and_is_reloaded_from_history(self):
        from .billing import change_credit

        self.model_a.adaptive_min_output = 4
        self.model_a.input_price_per_million_rial = 1000000
        self.model_a.output_price_per_million_rial = 1000000
        self.model_a.output_parameter = "max_completion_tokens"
        self.model_a.save()
        change_credit(self.user.pk, "grant", 85, "limited", "test")
        payloads = []

        def handle(request):
            payloads.append(json.loads(request.content))
            return success()

        with patch.dict(os.environ, {"LLM_FIRST_API_KEY": "mock"}), upstream(handle):
            result = self.send_json(self.model_a)
        self.assertEqual(result["errors"], [])
        limit = 85 - 2 * self.model_a.framing_tokens - len("hello")
        self.assertEqual(payloads[0]["max_completion_tokens"], limit)
        self.assertNotIn("max_tokens", payloads[0])
        saved = self.api.get(f"/api/conversations/{self.chat.pk}/").data["messages"][-1]
        self.assertEqual(saved["limited_output_tokens"], limit)
        self.assertEqual(saved["cost_rial"], 30)
        self.model_a.refresh_from_db()
        self.assertGreater(self.model_a.max_output_tokens, limit)

    def test_multiple_models_share_one_connection(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        extra = LanguageModel.objects.create(
            input_price_per_million_rial=0,
            output_price_per_million_rial=0,
            name="other",
            provider="openai",
            model_id="other-id",
            connection=self.a,
        )
        self.user.account.allowed_models.add(extra)
        seen = []

        def handler(request):
            seen.append(
                (request.headers["Authorization"], json.loads(request.content)["model"])
            )
            return success()

        with (
            patch.dict(os.environ, {"LLM_FIRST_API_KEY": "shared-test-key"}),
            upstream(handler),
        ):
            self.assertEqual(self.send_json(self.model_a, extra)["errors"], [])
        self.assertCountEqual(
            seen,
            [
                ("Bearer shared-test-key", "shared-id"),
                ("Bearer shared-test-key", "other-id"),
            ],
        )

    def test_missing_key_does_not_fall_back_to_legacy_key(self):
        with (
            patch.dict(
                os.environ, {"LLM_API_KEY": "legacy-test-key", "LLM_FIRST_API_KEY": ""}
            ),
            patch("portal.providers.httpx.AsyncClient") as client,
        ):
            result = self.send_json(self.model_a)
            self.assertEqual(len(result["errors"]), 1)
            self.assertEqual(result["messages"][-1]["status"], "failed")
            client.assert_not_called()

    def assert_connection_rejected(self, detail):
        with patch("portal.providers.httpx.AsyncClient") as client:
            result = self.send_json(self.model_a)
        client.assert_not_called()
        self.assertEqual(
            result["errors"], [{"model": self.model_a.name, "detail": detail}]
        )
        self.assertEqual(result["messages"][-1]["status"], "failed")

    def test_disabled_or_missing_connection_never_calls_http(self):
        detail = "اتصال سرویس مدل تنظیم نشده یا غیرفعال است."
        self.a.enabled = False
        self.a.save(update_fields=["enabled"])
        self.assert_connection_rejected(detail)
        self.model_a.connection = None
        self.model_a.save(update_fields=["connection"])
        self.assert_connection_rejected(detail)

    def test_keyless_local_connection_sends_no_authorization(self):
        self.a.base_url = "http://localhost:11434/v1"
        self.a.api_key_env = ""
        self.a.streaming_enabled = False
        self.a.save()

        def handler(request):
            self.assertNotIn("Authorization", request.headers)
            self.assertEqual(request.url.host, "localhost")
            return success()

        with upstream(handler):
            self.assertEqual(self.send_json(self.model_a)["errors"], [])

    def test_invalid_urls_and_secret_references_rejected_before_network(self):
        detail = "تنظیمات اتصال سرویس مدل معتبر نیست."
        for value in [
            "ftp://first.example/v1",
            "https://user:password@first.example/v1",
            "https://first.example/v1?api_key=secret",
            "https://first.example/v1#fragment",
            "https://first.example/v1?",
            "https://first.example/v1#",
        ]:
            with self.subTest(url=value):
                self.a.base_url = value
                self.a.save()
                self.assert_connection_rejected(detail)
        self.a.base_url = "https://first.example/v1"
        for value in [
            "POSTGRES_PASSWORD",
            "DJANGO_SECRET_KEY",
            "actual-secret-key-value",
            "LLM_API_KEY\n",
        ]:
            with self.subTest(reference=value):
                self.a.api_key_env = value
                self.a.save()
                self.assert_connection_rejected(detail)

    def test_admin_model_validation_and_connection_protection(self):
        self.model_a.connection = None
        with self.assertRaises(ValidationError):
            self.model_a.full_clean()
        self.model_a.connection = self.a
        self.model_a.provider = "demo"
        with self.assertRaises(ValidationError):
            self.model_a.full_clean()
        with self.assertRaises(ProtectedError):
            self.a.delete()

    def test_redirect_is_not_followed_with_credentials(self):
        seen = []

        def handler(request):
            seen.append(str(request.url))
            return httpx.Response(
                307,
                headers={"Location": "https://unrelated.example/v1/chat/completions"},
            )

        with (
            patch.dict(os.environ, {"LLM_FIRST_API_KEY": "first-test-key"}),
            upstream(handler),
        ):
            result = self.send_json(self.model_a)
            self.assertIn("HTTP 307", result["errors"][0]["detail"])
            self.assertEqual(result["messages"][-1]["status"], "failed")
        self.assertEqual(seen, ["https://first.example/v1/chat/completions"])

    def test_api_comparison_routing_partial_failure_and_no_connection_leak(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        account = self.user.account
        models = self.api.get("/api/models/").data
        self.assertEqual(
            set(models[0]),
            {
                "id",
                "name",
                "provider",
                "context_window",
                "max_output_tokens",
                "thinking_levels",
                "thinking_default",
                "reasoning_supported",
                "reasoning_profile",
                "input_price_per_million_rial",
                "output_price_per_million_rial",
            },
        )

        def handler(request):
            if request.url.host == "second.example":
                return httpx.Response(
                    401, text="private upstream response second-test-key"
                )
            return success()

        with (
            patch.dict(
                os.environ,
                {
                    "LLM_FIRST_API_KEY": "first-test-key",
                    "LLM_SECOND_API_KEY": "second-test-key",
                },
            ),
            upstream(handler),
        ):
            result = self.send_json(self.model_a, self.model_b)
        self.assertEqual(len(result["errors"]), 1)
        self.assertEqual(result["errors"][0]["model"], "B")
        payload = json.dumps(result)
        for private in [
            "first.example",
            "second.example",
            "test-key",
            "LLM_FIRST_API_KEY",
            "private upstream",
        ]:
            self.assertNotIn(private, payload)
        account.refresh_from_db()
        self.assertEqual(account.tokens_used, 30)
        self.assertEqual(
            ModelUsage.objects.get(user=self.user, model=self.model_a).input_tokens, 10
        )
        self.assertEqual(
            ModelUsage.objects.get(user=self.user, model=self.model_b).billed_rial, 0
        )


class ConnectionMigrationTests(TransactionTestCase):
    def test_legacy_models_keep_old_endpoint_and_env_reference(self):
        before = [("portal", "0002_modelusage")]
        after = [("portal", "0003_modelconnection_languagemodel_connection")]
        executor = MigrationExecutor(connection)
        executor.migrate(before)
        try:
            old = executor.loader.project_state(before).apps.get_model(
                "portal", "LanguageModel"
            )
            real = old.objects.create(
                name="legacy", provider="openai", model_id="existing"
            )
            demo = old.objects.create(name="demo", provider="demo", model_id="demo")
            with self.settings(LLM_BASE_URL="https://legacy.example/v1"):
                executor = MigrationExecutor(connection)
                executor.migrate(after)
            apps = executor.loader.project_state(after).apps
            Model = apps.get_model("portal", "LanguageModel")
            Connection = apps.get_model("portal", "ModelConnection")
            migrated = Connection.objects.get(
                pk=Model.objects.get(pk=real.pk).connection_id
            )
            self.assertEqual(migrated.base_url, "https://legacy.example/v1")
            self.assertEqual(migrated.api_key_env, "LLM_API_KEY")
            self.assertIsNone(Model.objects.get(pk=demo.pk).connection_id)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())

    def test_legacy_unanswered_questions_stay_out_of_model_context(self):
        before = [("portal", "0003_modelconnection_languagemodel_connection")]
        executor = MigrationExecutor(connection)
        executor.migrate(before)
        try:
            apps = executor.loader.project_state(before).apps
            user = apps.get_model("auth", "User").objects.create(username="history")
            chat = apps.get_model("portal", "Conversation").objects.create(
                user=user, title="old"
            )
            model = apps.get_model("portal", "LanguageModel").objects.create(
                name="old", provider="demo"
            )
            rows = apps.get_model("portal", "Message").objects
            orphan = rows.create(conversation=chat, role="user", content="unanswered")
            prompt = rows.create(conversation=chat, role="user", content="answered")
            answer = rows.create(
                conversation=chat,
                role="assistant",
                content="ok",
                model=model,
                input_tokens=5,
                output_tokens=1,
            )
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())

        from .models import Message
        from .services import reserve_turn

        self.assertEqual(Message.objects.get(pk=orphan.pk).status, "failed")
        self.assertEqual(Message.objects.get(pk=prompt.pk).status, "completed")
        reply = Message.objects.get(pk=answer.pk)
        self.assertEqual(
            (reply.parent_id, reply.input_tokens, reply.output_tokens),
            (prompt.pk, 5, 1),
        )
        self.assertEqual(
            (reply.total_tokens, reply.reasoning_tokens, reply.reasoning_content),
            (6, None, None),
        )
        current_user = get_user_model().objects.get(pk=user.pk)
        current_chat = Conversation.objects.get(pk=chat.pk)
        legacy = LanguageModel.objects.get(pk=model.pk)
        self.assertIsNone(legacy.input_price_per_million_rial)
        self.assertIsNone(reply.cost_rial)
        LanguageModel.objects.filter(pk=model.pk).update(
            input_price_per_million_rial=0, output_price_per_million_rial=0
        )
        _, jobs = reserve_turn(current_user, current_chat, "next", [model.pk])
        self.assertEqual(
            [m["content"] for m in jobs[0].messages], ["answered", "ok", "next"]
        )
