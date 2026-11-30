from .billing import change_credit
import asyncio
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from threading import Barrier
from time import sleep
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import close_old_connections, connection
from django.test import TestCase, TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from .models import (
    SystemSettings,
    Account,
    Conversation,
    LanguageModel,
    Message,
    ModelConnection,
    ModelUsage,
)
from .providers import ProviderError, ProviderEvent
from .streaming import send_message


@contextmanager
def mock_completion(**kwargs):
    # A controlled async provider still goes through the real merge/settlement path.
    from unittest.mock import Mock

    mock = Mock(**kwargs)

    async def generate(model, messages, settings):
        text, incoming, outgoing = await asyncio.to_thread(mock, model, messages)
        yield ProviderEvent("delta", text=text)
        yield ProviderEvent("usage", input_tokens=incoming, output_tokens=outgoing)
        yield ProviderEvent("done")

    with patch("portal.streaming.stream_complete", generate):
        yield mock


class PortalTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            "alice", password="test-strong-password"
        )
        self.other = get_user_model().objects.create_user(
            "bob", password="test-strong-password"
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.account = Account.objects.get(user=self.user)
        change_credit(self.user.pk, "grant", 100000, "setup", "test")
        self.a = LanguageModel.objects.create(
            input_price_per_million_rial=1000000,
            output_price_per_million_rial=1000000,
            name="A",
            model_id="a",
            provider="demo",
            max_output_tokens=2048,
        )
        self.b = LanguageModel.objects.create(
            input_price_per_million_rial=1000000,
            output_price_per_million_rial=1000000,
            name="B",
            model_id="b",
            provider="demo",
            max_output_tokens=2048,
        )
        self.user.account.allowed_models.add(self.a, self.b)
        self.conversation = Conversation.objects.create(user=self.user, title="test")
        self.url = f"/api/conversations/{self.conversation.pk}/"

    def send(self, **overrides):
        return self.client.post(
            self.url,
            {"content": "سلام", "model_ids": [self.a.pk], **overrides},
            format="json",
        )

    def test_authentication_required(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get("/api/models/").status_code, 403)

    def test_user_cannot_read_write_or_delete_another_conversation(self):
        self.client.force_authenticate(self.other)
        for method in ["get", "post", "patch", "delete"]:
            self.assertEqual(getattr(self.client, method)(self.url).status_code, 404)
        self.assertEqual(self.client.get("/api/conversations/").data["results"], [])

    def test_rename_and_search_visible_history(self):
        for title in ("", "  ", "x" * 101):
            self.assertEqual(
                self.client.patch(self.url, {"title": title}).status_code, 400
            )
        self.assertEqual(
            self.client.patch(self.url, {"title": " طرح پژوهش "}).data["title"],
            "طرح پژوهش",
        )
        Conversation.objects.create(user=self.other, title="پژوهش خصوصی")
        old = Conversation.objects.create(user=self.user, title="پژوهش قدیمی")
        Conversation.objects.filter(pk=old.pk).update(
            created_at=timezone.now() - timedelta(days=31)
        )
        result = self.client.get("/api/conversations/", {"q": "پژوهش"}).data
        self.assertEqual(
            [row["id"] for row in result["results"]], [self.conversation.pk]
        )
        self.assertFalse(
            self.client.get("/api/conversations/", {"q": "test"}).data["results"]
        )
        self.assertEqual(
            self.client.patch(
                f"/api/conversations/{old.pk}/", {"title": "new"}
            ).status_code,
            404,
        )
        browser = APIClient(enforce_csrf_checks=True)
        browser.force_login(self.user)
        self.assertEqual(browser.patch(self.url, {"title": "blocked"}).status_code, 403)

    def test_search_across_pages_and_show_processing(self):
        Conversation.objects.bulk_create(
            [Conversation(user=self.user, title=f"needle {i}") for i in range(51)]
        )
        hit = Conversation.objects.filter(title="needle 0").get()
        Message.objects.create(
            conversation=hit, role="user", content="pending", status="running"
        )
        result = self.client.get("/api/conversations/", {"q": "needle"}).data
        self.assertEqual(result["count"], 51)
        self.assertIn("q=needle", result["next"])
        page = self.client.get("/api/conversations/", {"q": "needle", "page": 2}).data
        self.assertEqual(
            [(c["id"], c["is_processing"]) for c in page["results"]], [(hit.pk, True)]
        )

    def test_comparison_records_usage_and_separate_histories(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        with mock_completion(return_value=("answer", 10, 20)) as provider:
            self.assertEqual(
                self.send(model_ids=[self.a.pk, self.b.pk]).status_code, 200
            )
            self.assertEqual(Message.objects.count(), 3)
            self.account.refresh_from_db()
            self.assertEqual(self.account.tokens_used, 60)
            self.assertEqual(ModelUsage.objects.count(), 2)
            self.send()
            history = provider.call_args.args[1]
            self.assertEqual(
                [m["role"] for m in history], ["user", "assistant", "user"]
            )

    def test_insufficient_quota_never_calls_provider(self):
        change_credit(self.user.pk, "set", 1, "insufficient", "test")
        with mock_completion() as provider:
            self.assertEqual(self.send().status_code, 400)
            provider.assert_not_called()
        self.assertFalse(Message.objects.exists())

    def test_paid_turn_with_credit_can_exceed_historical_token_limit(self):
        Account.objects.filter(pk=self.account.pk).update(token_limit=0)
        result = self.send()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["errors"], [])
        profile = self.client.get("/api/auth/me/").data
        self.assertEqual(profile["token_limit"], 0)
        self.assertGreater(profile["tokens_used"], 0)
        self.assertGreater(profile["credit_used_rial"], 0)

    def test_context_rejection_never_calls_provider(self):
        self.a.context_window = 10
        self.a.save()
        with mock_completion() as provider:
            self.assertEqual(self.send().status_code, 400)
            provider.assert_not_called()

    def test_duplicate_disabled_and_invalid_inputs(self):
        self.assertEqual(self.send(model_ids=[self.a.pk, self.a.pk]).status_code, 400)
        self.assertEqual(self.send(content="  ").status_code, 400)
        self.a.enabled = False
        self.a.save()
        self.assertEqual(self.send().status_code, 403)

    def test_partial_failure_preserves_success_and_usage(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        with mock_completion(
            side_effect=[("answer", 10, 20), ProviderError("unavailable")],
        ):
            result = self.send(model_ids=[self.a.pk, self.b.pk])
        self.assertEqual(len(result.data["errors"]), 1)
        self.account.refresh_from_db()
        self.assertEqual(self.account.tokens_used, 30)
        self.assertEqual(
            Message.objects.filter(role="assistant", status="completed").count(), 1
        )
        self.assertEqual(
            Message.objects.filter(role="assistant", status="failed").count(), 1
        )

    def test_retention_preserves_usage(self):
        self.send()
        Conversation.objects.filter(pk=self.conversation.pk).update(
            created_at=timezone.now() - timedelta(days=31)
        )
        self.assertEqual(self.client.get(self.url).status_code, 404)
        call_command("purge_history")
        self.assertFalse(Conversation.objects.exists())
        self.assertTrue(ModelUsage.objects.exists())
        self.account.refresh_from_db()
        self.assertGreater(self.account.tokens_used, 0)

    def test_report_requires_admin(self):
        self.assertEqual(self.client.get("/api/usage/").status_code, 403)
        self.user.is_staff = True
        self.user.save()
        self.assertEqual(self.client.get("/api/usage/").status_code, 403)
        self.user.is_superuser = True
        self.user.save()
        self.assertEqual(self.client.get("/api/usage/").status_code, 200)

    def test_login_and_logout_enforce_csrf(self):
        client = APIClient(enforce_csrf_checks=True)
        data = {"username": "alice", "password": "test-strong-password"}
        self.assertEqual(
            client.post("/api/auth/login/", data, format="json").status_code, 403
        )
        csrf = client.get("/api/auth/csrf/").json()["csrfToken"]
        self.assertEqual(
            client.post(
                "/api/auth/login/", data, format="json", HTTP_X_CSRFTOKEN=csrf
            ).status_code,
            200,
        )
        self.assertEqual(client.get("/api/auth/me/").status_code, 200)
        self.assertEqual(client.post("/api/auth/logout/").status_code, 403)
        csrf = client.get("/api/auth/csrf/").json()["csrfToken"]
        self.assertEqual(
            client.post("/api/auth/logout/", HTTP_X_CSRFTOKEN=csrf).status_code, 204
        )
        self.assertEqual(client.get("/api/auth/me/").status_code, 403)

    def test_missing_real_provider_key(self):
        self.a.provider = "openai"
        self.a.connection = ModelConnection.objects.create(
            name="missing key",
            base_url="https://missing.example/v1",
            api_key_env="LLM_API_KEY",
        )
        self.a.save(update_fields=["provider", "connection"])
        with (
            patch.dict(os.environ, {"LLM_API_KEY": ""}),
            patch("portal.providers.httpx.AsyncClient") as transport,
        ):
            result = self.send()
            transport.assert_not_called()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["errors"][0]["model"], self.a.name)
        self.assertEqual(result.data["messages"][-1]["status"], "failed")


class ConcurrentQuotaTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_parallel_requests_cannot_spend_same_quota(self):
        user = get_user_model().objects.create_user("parallel")
        account = user.account
        change_credit(user.pk, "grant", 2120, "setup", "test")
        model = LanguageModel.objects.create(
            input_price_per_million_rial=1000000,
            output_price_per_million_rial=1000000,
            name="mock",
            model_id="mock",
            provider="demo",
            max_output_tokens=2048,
        )
        user.account.allowed_models.add(model)
        conversation = Conversation.objects.create(user=user, title="parallel")
        start = Barrier(2)

        def provider(*args):
            sleep(0.15)  # Expose an interleaving if the database lock is removed.
            return "answer", 10, 2048

        def worker(_):
            close_old_connections()
            try:
                start.wait(timeout=5)
                send_message(user, conversation, "hello", [model.pk])
                return "sent"
            except ValidationError:
                return "quota"
            finally:
                connection.close()

        with mock_completion(side_effect=provider) as upstream:
            with ThreadPoolExecutor(max_workers=2) as pool:
                outcomes = list(pool.map(worker, range(2)))
        self.assertCountEqual(outcomes, ["sent", "quota"])
        self.assertEqual(upstream.call_count, 1)
        account.refresh_from_db()
        self.assertEqual(account.tokens_used, 2058)
