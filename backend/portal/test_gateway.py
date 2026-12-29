from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from ipaddress import ip_network
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.management import call_command
from django.db import connections
from django.test import (
    Client,
    TransactionTestCase,
    skipUnlessDBFeature,
    override_settings,
)
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from . import billing, services, exchange_rate
from .gateway import accounting, auth, routing
from .gateway.errors import Failure
from .models import (
    APIKey,
    APIRequest,
    Conversation,
    CreditTransaction,
    GatewaySettings,
    LanguageModel,
    Message,
    ModelConnection,
)
from .providers import ProviderError, ProviderEvent
from .tokens import Usage


class GatewayFixture:
    def setUp(self):
        super().setUp()
        self.user = get_user_model().objects.create_user("member")
        self.admin = get_user_model().objects.create_superuser("operator")
        GatewaySettings.objects.create(enabled=True)
        self.conn = ModelConnection.objects.create(
            name="upstream", base_url="https://example.org/v1", api_key_env=""
        )
        self.model = self.add_model(self.conn)
        self.key = APIKey.objects.create(
            user=self.user,
            created_by=self.admin,
            name="app",
            expires_at=timezone.now() + timedelta(days=7),
        )
        self.raw = auth.reveal(self.user, self.key.pk)
        self.headers = dict(HTTP_AUTHORIZATION="Bearer " + self.raw)
        self.data = {
            "model": self.model.public_id,
            "messages": [
                {"role": "system", "content": "instructions"},
                {"role": "user", "content": "private"},
                {"role": "assistant", "content": "first"},
                {"role": "user", "content": "second"},
            ],
        }
        billing.change_credit(self.user.pk, "grant", 1000, "grant", "fixture")

    def add_model(self, conn):
        model = LanguageModel.objects.create(
            name="model",
            provider="openai",
            model_id="same",
            connection=conn,
            max_output_tokens=100,
            input_price_per_million_rial=1000000,
            output_price_per_million_rial=1000000,
        )
        self.user.account.allowed_models.add(model)
        return model

    def send(self, **params):
        return self.client.post(
            "/v1/chat/completions",
            {**self.data, **params},
            content_type="application/json",
            **self.headers,
        )

    def get(self, path="models", **meta):
        return self.client.get("/v1/" + path, **{**self.headers, **meta})


class GatewayTests(GatewayFixture, TransactionTestCase):
    def test_disabled_gate_and_csrf(self):
        GatewaySettings.objects.all().delete()
        self.assertEqual(self.get().status_code, 503)
        path = "/api/admin/api-keys/settings/"
        strict = Client(enforce_csrf_checks=True)
        strict.force_login(self.admin)
        self.assertEqual(
            strict.post(path, {}, content_type="application/json").status_code, 403
        )
        strict.force_login(self.user)
        self.assertEqual(
            strict.post(
                f"/api/api-keys/{self.key.pk}/reveal/",
                {},
                content_type="application/json",
            ).status_code,
            403,
        )
        self.client.force_login(self.admin)
        form = self.client.get(path).json()
        form.update(enabled=True, confirm=True, base_url="https://api.example.org/v1")
        self.assertEqual(
            self.client.post(path, form, content_type="application/json").status_code,
            200,
        )
        self.assertEqual(self.get().status_code, 200)
        form.update(max_bytes=2000000)
        self.assertEqual(
            self.client.post(path, form, content_type="application/json").status_code,
            400,
        )

    def test_price_book_and_partial_usage(self):
        def set_rate(amount):
            exchange_rate.update_policy(
                self.admin,
                "manual",
                dict(
                    toman=Decimal(amount),
                    reason="test",
                    valid_until=timezone.now() + timedelta(hours=1),
                ),
            )

        set_rate(100000)
        LanguageModel.objects.update(
            pricing_currency="USD",
            input_price_per_million_usd=2,
            output_price_per_million_usd=4,
            markup_percent=10,
        )
        row = self.make_hold()
        set_rate(120000)
        accounting.finish(row, usage=Usage(None, None, 10, 2))
        posting = CreditTransaction.objects.get(kind="usage")
        self.assertEqual(posting.exchange_rate_snapshot_rial, 1000000)
        self.assertEqual(posting.amount_rial, -27)
        self.assertEqual(posting.source, "partial")
        self.assertEqual(posting.unsplit_tokens, 10)
        call_command("audit_billing")

    def test_denial_release_retry_and_no_ledger_for_rejected_work(self):
        billing.change_credit(self.user.pk, "set", 1, "lower", "test")
        with patch("portal.providers.stream_complete") as upstream:
            response = self.send()
            self.assertEqual(response.json()["error"]["code"], "insufficient_quota")
            upstream.assert_not_called()
        self.assertFalse(CreditTransaction.objects.filter(kind="usage").exists())
        self.assertFalse(APIRequest.objects.filter(status="running").exists())
        self.assertEqual(self.get("balance").json()["credit_reserved_rial"], 0)

    def test_retention_and_csv(self):
        row = self.make_hold()
        accounting.finish(row, usage=Usage(1, 2, 3))
        self.get()
        APIRequest.objects.update(finished_at=timezone.now() - timedelta(days=91))
        call_command("purge_api_metadata")
        self.assertEqual(APIRequest.objects.get().pk, row.pk)
        APIKey.objects.update(name="=unsafe")
        self.client.force_login(self.admin)
        response = self.client.get("/api/admin/api-keys/report/?export=csv")
        csv = b"".join(response.streaming_content)
        self.assertIn(b"'=unsafe", csv)
        self.assertNotIn(self.raw.encode(), csv)

    @skipUnlessDBFeature("has_select_for_update")
    def test_rate_race_and_tpm_reconciliation(self):
        APIKey.objects.update(concurrency=1, tpm=122)
        self.assertEqual(self.parallel([self.make_hold] * 2), [False, True])
        accounting.finish(APIRequest.objects.get(), usage=Usage(1, 1, 2))
        self.assertEqual(self.make_hold().reserved_tokens, 120)

    def test_private_data_absent_from_logs(self):
        with self.assertLogs("django.request", level="WARNING") as logs:
            self.send(headers={"Authorization": self.raw})
        self.assertNotIn(self.raw, str(logs.output))
        self.assertNotIn("private", str(logs.output))
        self.assertNotIn(self.raw, repr(list(APIKey.objects.values())))

    def test_authentication(self):
        for value in (
            "",
            "Bearer wrong",
            "Basic " + self.raw,
            "Bearer " + self.raw + "x",
            "Bearer " + self.raw[:-1] + ("x" if self.raw[-1] != "x" else "y"),
        ):
            denied = self.get(HTTP_AUTHORIZATION=value)
            self.assertEqual(denied.status_code, 401)
            self.assertTrue(denied["X-Request-ID"])
        self.assertEqual(
            self.client.get("/api/auth/me/", **self.headers).status_code, 403
        )
        self.client.force_login(self.user)
        self.assertEqual(self.client.get("/v1/models").status_code, 401)
        self.assertEqual(self.client.get("/api/admin/api-keys/").status_code, 403)
        now = timezone.now()
        for fields, code in [
            (
                {
                    "starts_at": now - timedelta(days=2),
                    "expires_at": now - timedelta(days=1),
                },
                "expired_api_key",
            ),
            ({"starts_at": now + timedelta(days=1)}, "api_key_scheduled"),
            ({"suspended": True}, "api_key_suspended"),
            ({"revoked_at": now}, "revoked_api_key"),
            ({"enabled": False}, "api_key_disabled"),
        ]:
            APIKey.objects.filter(pk=self.key.pk).update(**fields)
            self.assertEqual(self.get().json()["error"]["code"], code)
            APIKey.objects.filter(pk=self.key.pk).update(
                **{name: getattr(self.key, name) for name in fields}
            )
        self.user.is_active = False
        self.user.save()
        self.assertEqual(self.get().json()["error"]["code"], "account_disabled")

    def test_public_model_id_and_alias(self):
        first = self.get().json()["data"][0]
        self.assertIsInstance(first["created"], int)
        self.assertNotIn("example.org", str(first))
        self.model.name = "renamed"
        self.model.save()
        self.assertEqual(self.get().json()["data"], [first])
        self.model.public_alias = "example"
        self.model.save()
        self.assertEqual(self.get("models/alias-example").json()["id"], "alias-example")
        self.assertEqual(self.get("models/" + first["id"]).status_code, 404)

    def test_usage_and_handoff_are_scoped_by_owner_and_key(self):
        other = APIKey.objects.create(
            user=self.user,
            created_by=self.admin,
            name="another",
            expires_at=self.key.expires_at,
        )
        raw = auth.reveal(self.user, other.pk)
        row = self.make_hold()
        accounting.finish(row, usage=Usage(1, 2, 3))
        self.assertEqual(
            self.get("usage", HTTP_AUTHORIZATION="Bearer " + raw).json()["requests"], 0
        )
        self.client.force_login(self.admin)
        self.assertEqual(
            self.client.get(f"/api/api-keys/{self.key.pk}/").status_code, 404
        )
        self.assertEqual(
            self.get("usage?from=2020-01-02&to=2020-01-01").status_code, 400
        )
        self.assertEqual(self.get("usage?to=2020-01-01").json()["requests"], 0)

    def test_model_grants(self):
        other = self.add_model(
            ModelConnection.objects.create(
                name="other", base_url="https://example.com/v1", api_key_env=""
            )
        )
        self.assertEqual(
            {m["id"] for m in self.get().json()["data"]},
            {self.model.public_id, other.public_id},
        )
        self.key.restricted = True
        self.key.save(update_fields=["restricted"])
        self.assertEqual(self.get().json()["data"], [])
        self.key.allowed_models.add(other)
        self.assertEqual(self.get("models/" + self.model.public_id).status_code, 403)
        self.user.account.allowed_models.clear()
        group = Group.objects.create(name="team")
        other.allowed_groups.add(group)
        self.user.groups.add(group)
        self.assertEqual(self.get("models/" + other.public_id).status_code, 200)
        for obj in [other, other.connection]:
            obj.enabled = False
            obj.save()
            self.assertEqual(self.get().json()["data"], [])
            obj.enabled = True
            obj.save()
        self.user.groups.clear()
        self.assertEqual(self.send(model=other.public_id).status_code, 403)

    def test_validation(self):
        for fields in (
            {"max_tokens": 101},
            {"messages": [{"role": "user", "content": "x" * 150000}]},
            {"stream": "true"},
            {"stream_options": {}},
            {"seed": True},
            {"top_p": 2},
            {"temperature": -1},
            {"base_url": "https://example.com"},
            {"headers": {}},
            {"response_format": {"type": "json_schema"}},
            {"messages": [{"role": "user", "content": "ok", "images": []}]},
        ):
            self.assertEqual(self.send(**fields).status_code, 400, fields.keys())
        self.assertEqual(
            self.send(messages=[{"role": "user", "content": "a" * 280000}]).status_code,
            413,
        )
        self.assertFalse(CreditTransaction.objects.filter(kind="usage").exists())

    def test_cost_and_reporting(self):
        async def mock(model, messages, **kwargs):
            self.assertEqual(model.max_output_tokens, 45)
            self.assertEqual(kwargs["generation"], {"temperature": 0.2})
            yield ProviderEvent("delta", "answer")
            yield ProviderEvent(
                "usage",
                input_tokens=5,
                output_tokens=8,
                total_tokens=13,
                reasoning_tokens=2,
                cached_input_tokens=1,
            )
            yield ProviderEvent("done", finish_reason="stop")

        with patch("portal.providers.stream_complete", mock):
            response = self.send(max_completion_tokens=45, temperature=0.2)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["usage"]["total_tokens"], 13)
        self.assertFalse(Message.objects.exists() or Conversation.objects.exists())
        self.assertNotIn("private", str(list(APIRequest.objects.values())))
        row = APIRequest.objects.get()
        self.assertEqual(row.cost_rial, 13)
        self.assertFalse(accounting.finish(row))
        self.assertEqual(self.get("balance").json()["key_used_rial"], 13)
        self.assertEqual(self.get("usage").json()["requests"], 1)
        self.assertEqual(self.get("key/info").json()["models"], [self.model.public_id])
        self.client.force_login(self.user)
        self.assertEqual(
            self.client.get(f"/api/api-keys/{self.key.pk}/").json()["summary"][
                "cost_rial"
            ],
            13,
        )
        self.client.force_login(self.admin)
        self.assertEqual(
            self.client.get("/api/admin/api-keys/report/").json()["summary"][
                "requests"
            ],
            1,
        )
        self.assertEqual(
            self.client.get("/api/admin/api-keys/?model=" + str(self.model.pk)).json()[
                "count"
            ],
            1,
        )
        for channel, n in [("api", 1), ("chat", 0)]:
            self.assertEqual(
                self.client.get(
                    "/api/admin/billing/transactions/?channel=" + channel
                ).json()["count"],
                n,
            )
        call_command("audit_billing")

    def test_timeout_unknown_and_partial(self):
        async def mock(*a, **kw):
            if False:
                yield
            raise ProviderError("secret", code="timeout")

        with patch("portal.providers.stream_complete", mock):
            result = self.send()
        self.assertEqual(result.status_code, 504)
        self.assertNotIn("secret", str(result.content))
        self.assertEqual(APIRequest.objects.get().billing_status, "review")

        async def broken(*a, **kw):
            yield ProviderEvent("delta", "foo")
            raise ProviderError("bad")

        with patch("portal.providers.stream_complete", broken):
            self.assertEqual(self.send().status_code, 502)
        self.assertEqual(
            APIRequest.objects.get(http_status=502).billing_source, "estimated"
        )
        self.assertEqual(self.get("balance").json()["credit_reserved_rial"], 0)

    def test_quota_ip(self):
        self.key.networks = ["192.0.2.0/24"]
        self.key.save(update_fields=["networks"])
        self.assertEqual(self.get(HTTP_X_FORWARDED_FOR="192.0.2.4").status_code, 403)
        with override_settings(GATEWAY_TRUSTED_PROXIES=[ip_network("127.0.0.1")]):
            self.assertEqual(self.get(HTTP_X_REAL_IP="192.0.2.1").status_code, 200)
        APIKey.objects.update(networks=[], tpm=1)
        self.assertEqual(self.send().json()["error"]["code"], "token_limit_exceeded")
        APIKey.objects.update(tpm=60000, limit_rial=1)
        self.assertEqual(self.send().json()["error"]["code"], "spending_limit_exceeded")
        APIKey.objects.update(rpm=3)
        self.assertTrue(self.get().has_header("Retry-After"))

    def test_admin_and_delivery(self):
        now = timezone.now()
        data = dict(
            action="issue",
            confirm=True,
            user=self.user.pk,
            name="key",
            enabled=True,
            restricted=True,
            models=[self.model.pk],
            starts_at=now.isoformat(),
            expires_at=(now + timedelta(days=1)).isoformat(),
            rpm=2,
            tpm=1000,
            limit_toman="5.1",
            concurrency=1,
            networks=[],
            spent_rial=1000,
        )
        path = "/api/admin/api-keys/"

        def post(body, url=path):
            return self.client.post(url, body, content_type="application/json")

        self.client.force_login(self.admin)
        self.assertEqual(post(dict(data, models=[])).status_code, 400)
        pk = post(data).json()["id"]
        key = APIKey.objects.get(pk=pk)
        self.assertEqual((key.spent_rial, key.limit_rial), (0, 51))
        handoff = f"/api/api-keys/{pk}/reveal/"
        self.assertEqual(post({}, handoff).status_code, 404)
        self.client.force_login(self.user)
        result = post({}, handoff)
        self.assertIn("no-store", result["Cache-Control"])
        self.assertEqual(post({}, handoff).status_code, 403)
        self.assertNotIn(
            result.json()["token"], str(self.client.get("/api/api-keys/").content)
        )
        self.client.force_login(self.admin)
        for i, action in enumerate(
            ["suspend", "activate", "renew", "replace", "activate"], 1
        ):
            resp = post(
                dict(
                    confirm=True,
                    version=i,
                    action=action,
                    reason="lost",
                    expires_at=(now + timedelta(days=2)).isoformat(),
                ),
                f"{path}{pk}/",
            )
            self.assertEqual(resp.status_code, 400 if i == 5 else 200, resp.content)
        self.assertTrue(APIKey.objects.get(pk=pk).revoked_at)
        self.assertEqual(key.history.count(), 6)

    def parallel(self, actions):
        barrier = Barrier(len(actions))

        def run(action):
            try:
                barrier.wait(timeout=10)
                action()
                return True
            except (Failure, PermissionDenied, ValidationError):
                return False
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=len(actions)) as pool:
            return sorted(pool.map(run, actions))

    @skipUnlessDBFeature("has_select_for_update")
    def test_reveal_race(self):
        fresh = APIKey.objects.create(
            user=self.user,
            created_by=self.admin,
            name="race",
            expires_at=self.key.expires_at,
        )
        self.assertEqual(
            self.parallel([lambda: auth.reveal(self.user, fresh.pk)] * 2), [False, True]
        )

    def make_hold(self):
        row = accounting.start(self.key, {}, "chat/completions", 60)
        model = routing.resolve(row.key, self.model.public_id)
        return accounting.reserve(
            row, {}, routing.Plan(model, 20, [], {}, False, False)
        )

    def test_recovery_and_snapshot(self):
        APIKey.objects.update(concurrency=1)
        row = self.make_hold()
        self.assertEqual(
            self.get().json()["error"]["code"], "concurrency_limit_exceeded"
        )
        LanguageModel.objects.update(input_price_per_million_rial=999)
        accounting.finish(row, usage=Usage(20, 4, 24))
        self.assertEqual(CreditTransaction.objects.get(kind="usage").amount_rial, -24)
        stale = self.make_hold()
        APIRequest.objects.filter(pk=stale.pk).update(lease_until=timezone.now())
        self.assertEqual(services.recover_reservations(), 1)
        self.assertFalse(accounting.finish(stale))
        call_command("audit_billing")

    @skipUnlessDBFeature("has_select_for_update")
    def test_shared_wallet_race(self):
        billing.change_credit(self.user.pk, "set", 175, "lower", "test")
        chat = Conversation.objects.create(user=self.user, title="test")

        def web():
            return services.reserve_turn(
                self.user, chat, "hello", [self.model.pk], uuid4()
            )

        self.assertEqual(self.parallel([self.make_hold, web]), [False, True])
        call_command("audit_billing")

    @skipUnlessDBFeature("has_select_for_update")
    def test_key_race(self):
        APIKey.objects.update(limit_rial=180)
        self.assertEqual(self.parallel([self.make_hold] * 2), [False, True])
        call_command("audit_billing")
