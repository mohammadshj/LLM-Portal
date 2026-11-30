"""Synthetic gateway and public-catalog fixtures. All HTTP stays inside the tests."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from unittest.mock import patch

from asgiref.sync import async_to_sync
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.exceptions import PermissionDenied, ValidationError
from django.db import connections
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.exceptions import ValidationError as AdmissionError

from . import connection_auth, registry
from .billing import calculate_cost, change_credit
from .capabilities import capability_details, resolve, runtime_model
from .catalog_metadata import provider_facts
from .discovery import sync_models
from .discovery_http import DiscoveryError, safe_error
from .identity import IdentityIndex
from .models import Conversation, LanguageModel, ModelConnection, RegistrySnapshot
from .probing import INVALID, advance, plan_for
from .providers import _target, stream_complete
from .services import reserve_turn

GATEWAY = {
    "data": [
        {"id": "KubeAI/glm-53-chat-prod1", "created": 1790071775, "owned_by": ""},
        {
            "id": "Pardis/Kimi-K3",
            "created": 1795865521,
            "context_length": 1048576,
            "owned_by": "nvidia",
        },
        {
            "id": "dynamo deepseek v41/deepseek-v4.1-flash-prod1",
            "created": 1795865503,
            "context_length": 524288,
            "owned_by": "nvidia",
        },
    ]
}
CHALLENGE = {
    "type": "virtual_key_required",
    "is_bifrost_error": False,
    "status_code": 401,
    "error": {
        "message": "virtual key is required. Provide a virtual key via the x-bf-vk header."
    },
}
GENERIC = {"error": {"message": "provider API error (status 400)"}}
ANSWER = {
    "choices": [
        {
            "message": {
                "content": "4",
                "reasoning": "transient trace",
                "reasoning_details": [{"text": "transient trace"}],
            }
        }
    ]
}


class UniversalTests(TestCase):
    def setUp(self):
        self.conn = ModelConnection.objects.create(
            name="gateway", base_url="https://gateway.example/v1", api_key_env=""
        )
        self.model = LanguageModel.objects.create(
            name="route",
            provider="openai",
            model_id="Pardis/Kimi-K3",
            connection=self.conn,
            auto_thinking=True,
            input_price_per_million_rial=1000000,
            output_price_per_million_rial=1000000,
        )
        self.user = get_user_model().objects.create_user("member")
        self.user.account.allowed_models.add(self.model)
        self.operator = get_user_model().objects.create_superuser("probe-operator")
        change_credit(self.operator.pk, "grant", 10000, "probe", "test")

    def test_multi_provider_gateway_identity_override_and_reset(self):
        inventory = {
            "models.dev": {
                "moonshot": {"kimi-k3": {"reasoning": True}},
                "deepseek": {"deepseek-v4.1-flash": {"vision": False}},
            }
        }
        with (
            patch("portal.registry.inventories", return_value=(inventory, {})),
            patch("portal.discovery.read_json", return_value=GATEWAY),
        ):
            sync_models(self.conn.pk)
            models = {m.model_id: m for m in self.conn.models.all()}
            self.assertEqual(
                [
                    models[r["id"]].discovery_data["identity"]["status"]
                    for r in GATEWAY["data"]
                ],
                ["unknown", "qualified_leaf", "normalized"],
            )
            kimi = models["Pardis/Kimi-K3"]
            self.assertEqual(_target(kimi, [])[2]["model"], "Pardis/Kimi-K3")
            self.assertEqual(runtime_model(kimi).reasoning_profile.controls, [])
            self.assertNotIn("max_output_tokens", resolve(kimi)[0])
            self.assertEqual(
                models[GATEWAY["data"][2]["id"]].discovery_data["identity"]["provider"],
                "deepseek",
            )
            self.client.force_login(self.user)
            catalog = self.client.get("/api/models/?catalog=1").json()
            public = next(row for row in catalog if row["id"] == kimi.pk)
            self.assertEqual(public["reasoning_sources"]["reasoning"], "registry")
            self.assertNotIn("probe_data", public)
            kimi.canonical_provider, kimi.canonical_model = (
                "deepseek",
                "deepseek-v4.1-flash",
            )
            kimi.capability_overrides = {"vision": True}
            kimi.save()
            sync_models(self.conn.pk)
            kimi.refresh_from_db()
            self.assertEqual(kimi.discovery_data["identity"]["status"], "manual")
            self.assertTrue(resolve(kimi)[0]["vision"])
            kimi.canonical_model = kimi.canonical_provider = ""
            kimi.capability_overrides = {}
            kimi.save()
            sync_models(self.conn.pk)
            kimi.refresh_from_db()
            self.assertEqual(kimi.discovery_data["identity"]["provider"], "moonshot")
            self.assertEqual(kimi.output_price_per_million_rial, 1000000)

    def test_ambiguous_and_unknown(self):
        index = IdentityIndex({"models.dev": {"a": {"m-1": {}}, "b": {"m1": {}}}})
        self.assertEqual(index.match("x/M1-prod2")[0]["status"], "ambiguous")
        self.assertEqual(
            index.match("brand-new"), ({"status": "unknown", "candidates": []}, {}, {})
        )

    def test_header_challenge_then_chat_uses_only_selected_header(self):
        import httpx
        from .test_providers import mock_http

        self.conn.api_key_env = "LLM_TEST_API_KEY"
        self.conn.save()
        hint = safe_error(401, CHALLENGE, "auth", {})
        key = "example-test-key"
        with (
            patch.dict(os.environ, {"LLM_TEST_API_KEY": key}),
            patch("portal.registry.inventories", return_value=({}, {})),
            patch(
                "portal.discovery.read_json", side_effect=[hint, GATEWAY, GATEWAY]
            ) as listing,
        ):
            sync_models(self.conn.pk)
            sync_models(self.conn.pk)
            self.assertEqual(
                [c.args[1] for c in listing.call_args_list],
                [
                    {"Authorization": "Bearer " + key},
                    {"x-bf-vk": key},
                    {"x-bf-vk": key},
                ],
            )
            m = LanguageModel.objects.select_related("connection").get(pk=self.model.pk)

            def answer(req):
                self.assertNotIn("authorization", req.headers)
                self.assertEqual(req.headers["x-bf-vk"], key)
                self.assertEqual(json.loads(req.content)["model"], m.model_id)
                return httpx.Response(200, json=ANSWER)

            async def run():
                return [e.kind async for e in stream_complete(m, [])]

            with mock_http(answer):
                self.assertIn("done", async_to_sync(run)())
            self.assertNotIn(key, repr(m.discovery_data))
            self.conn.refresh_from_db()
            self.conn.base_url = "https://other.example"
            self.assertEqual(connection_auth.method(self.conn), "bearer")

    def test_structured_auth_challenge_through_pinned_http_transport(self):
        import httpx
        from .test_providers import mock_http

        self.conn.api_key_env = "LLM_TEST_API_KEY"
        self.conn.save()
        seen = []

        def reply(req):
            seen.append(
                (
                    req.method,
                    req.headers.get("Authorization"),
                    req.headers.get("x-bf-vk"),
                    req.headers["host"],
                )
            )
            status, body = (401, CHALLENGE) if len(seen) == 1 else (200, GATEWAY)
            return httpx.Response(
                status, stream=httpx.ByteStream(json.dumps(body).encode())
            )

        with (
            patch.dict(os.environ, {"LLM_TEST_API_KEY": "mock-value"}),
            patch("socket.getaddrinfo", return_value=[(2, 1, 6, "", ("8.8.8.8", 443))]),
            mock_http(reply),
            patch("portal.registry.inventories", return_value=({}, {})),
        ):
            sync_models(self.conn.pk)
        self.assertEqual(
            seen,
            [
                ("GET", "Bearer mock-value", None, "gateway.example"),
                ("GET", None, "mock-value", "gateway.example"),
            ],
        )
        self.conn.refresh_from_db()
        self.assertEqual(connection_auth.method(self.conn), "x-bf-vk")

    def test_explicit_headers_and_no_blind_401_retries(self):
        for h in ("x-goog-api-key", "x-api-key", "x-bf-vk", "custom"):
            self.conn.auth_method = h
            self.conn.custom_auth_header = "X-Org-Token"
            self.assertEqual(
                connection_auth.headers(self.conn, "abc"),
                {("X-Org-Token" if h == "custom" else h): "abc"},
            )
        self.conn.custom_auth_header = "Host"
        with self.assertRaises(ValidationError):
            self.conn.clean()
        self.conn.auth_method = "auto"
        self.conn.api_key_env = "LLM_TEST_API_KEY"
        self.conn.save()
        with (
            patch.dict(os.environ, {"LLM_TEST_API_KEY": "abc"}),
            patch(
                "portal.discovery.read_json", side_effect=DiscoveryError("auth", 401)
            ) as http,
        ):
            with self.assertRaises(DiscoveryError):
                sync_models(self.conn.pk)
            self.assertEqual(http.call_count, 1)

    def test_public_registry_ttl_outage_no_credentials(self):
        cache.clear()
        self.addCleanup(cache.clear)
        with (
            override_settings(DISCOVERY_REGISTRY_OFFLINE=False),
            patch(
                "portal.registry.read_json",
                side_effect=[
                    {"one": {"models": {"m": {"reasoning": True}}}},
                    {"data": [{"id": "two/a", "context_length": 100}]},
                ],
            ) as http,
        ):
            data, stats = registry.inventories()
            self.assertEqual(set(stats.values()), {"updated"})
            self.assertEqual(data["openrouter"]["two"]["a"], {"context_window": 100})
            self.assertTrue(all(c.args[1] == "" for c in http.call_args_list))
            self.assertEqual(set(registry.inventories()[1].values()), {"cached"})
            self.assertEqual(http.call_count, 2)
            RegistrySnapshot.objects.update(
                fetched_at=timezone.now() - timedelta(days=2)
            )
            http.side_effect = DiscoveryError("network")
            self.assertEqual(set(registry.inventories()[1].values()), {"stale"})
            self.assertEqual(registry.inventories()[0], data)
            self.assertEqual(http.call_count, 4)

    def test_metadata_nested_effort_modalities_and_distinct_limits(self):
        row = {
            "context_length": 100,
            "provider_output_limit": 50,
            "supported_parameters": [
                {"name": "thinking.effort", "options": ["a", "b"], "default": "b"},
                "parallel_tool_calls",
                "top_p",
                "temperature",
            ],
            "architecture": {
                "input_modalities": ["text", "audio", "image", "video", "file"],
                "output_modalities": ["text", "audio"],
            },
        }
        facts = provider_facts(row, "compatible")
        self.assertEqual(facts["wire"], "thinking_effort")
        self.assertNotIn("max_output_tokens", facts)
        for f in (
            "audio_input",
            "audio_output",
            "video_input",
            "file_input",
            "parallel_tool_calling",
            "temperature",
            "top_p",
        ):
            self.assertTrue(facts[f])
        with (
            patch(
                "portal.discovery.read_json",
                return_value={"data": [{**row, "id": self.model.model_id}]},
            ),
            patch("portal.registry.inventories", return_value=({}, {})),
        ):
            sync_models(self.conn.pk)
        self.model.refresh_from_db()
        profile = runtime_model(self.model).reasoning_profile
        self.assertEqual(
            profile.payload({"effort": "b"}), {"thinking": {"effort": "b"}}
        )
        with self.assertRaises(ValidationError):
            profile.payload({"effort": "x"})

    def test_probe_checks_operator_access_and_credit_before_live_call(self):
        plan = plan_for(self.model, ["native_effort"], ["low"], 32, 128)
        unfunded = get_user_model().objects.create_superuser("unfunded")
        with patch("portal.probing.observe") as provider:
            with self.assertRaises(PermissionDenied):
                advance(self.user, self.model.pk, plan, 0, True)
            with self.assertRaises(ValidationError):
                advance(unfunded, self.model.pk, plan, 0, True)
            LanguageModel.objects.filter(pk=self.model.pk).update(enabled=False)
            with self.assertRaises(PermissionDenied):
                advance(self.operator, self.model.pk, plan, 0, True)
            provider.assert_not_called()

    def test_probe_acceptance_negative_control_and_cache(self):
        plan = plan_for(
            self.model, ["router_effort", "native_effort"], ["low"], 64, 320
        )
        with patch(
            "portal.probing.read_json",
            side_effect=[
                ANSWER,
                DiscoveryError("http", 400),
                ANSWER,
                DiscoveryError("http", 400),
                ANSWER,
            ],
        ) as http:
            with self.assertRaises(ValidationError):
                advance(self.operator, self.model.pk, plan, 0, False)
            for i in range(5):
                data = advance(self.operator, self.model.pk, plan, i, True)
            self.assertEqual(advance(self.operator, self.model.pk, plan, 0, True), data)
            self.assertEqual(http.call_count, 5)
            payloads = [c.kwargs["payload"] for c in http.call_args_list]
            self.assertNotIn("reasoning", payloads[0])
            self.assertEqual(payloads[1]["reasoning"], {"effort": INVALID})
            self.assertEqual(payloads[4]["reasoning_effort"], "low")
        self.model.refresh_from_db()
        self.assertNotIn("transient trace", repr(data))
        self.assertEqual(
            data["facts"]["reasoning_formats"], ["reasoning", "reasoning_details"]
        )
        self.assertEqual(data["facts"]["efforts"], ["low"])
        self.assertNotIn("default_effort", data["facts"])
        self.assertEqual(
            runtime_model(self.model).reasoning_profile.payload({"effort": "low"}),
            {"reasoning": {"effort": "low"}},
        )
        self.assertIn(
            ("efforts", ["low"], "probe", "accepted", data["verified_at"]),
            capability_details(self.model),
        )
        self.model.probe_data["facts_expires"] = 0
        self.assertEqual(runtime_model(self.model).reasoning_profile.controls, [])

    def test_increasing_plan_reuses_successful_calls_and_negative_control(self):
        first = plan_for(self.model, ["native_effort"], ["low"], 32, 128)
        later = plan_for(self.model, ["native_effort"], ["low", "high"], 32, 128)
        with patch(
            "portal.probing.read_json",
            side_effect=[ANSWER, DiscoveryError("http", 400), ANSWER, ANSWER],
        ) as http:
            for i in range(3):
                advance(self.operator, self.model.pk, first, i, True)
            for i in range(4):
                result = advance(self.operator, self.model.pk, later, i, True)
            self.assertEqual(result["facts"]["efforts"], ["low", "high"])
            self.assertEqual(http.call_count, 4)
            self.assertTrue(all(row["cached"] for row in result["rows"][:3]))

    def test_ignored_parameter_generic_error_and_stop_conditions(self):
        plan = plan_for(self.model, ["native_effort"], ["low"], 32, 128)
        with patch("portal.probing.read_json", return_value=ANSWER):
            for i in range(3):
                data = advance(self.operator, self.model.pk, plan, i, True)
        self.assertNotIn("efforts", data["facts"])
        for error in (
            DiscoveryError("rate_limit", 429),
            DiscoveryError("timeout"),
            DiscoveryError("auth", 401),
            DiscoveryError("credit", 402),
            DiscoveryError("http", 400),
        ):
            LanguageModel.objects.filter(pk=self.model.pk).update(probe_data={})
            with patch("portal.probing.read_json", side_effect=error) as http:
                data = advance(self.operator, self.model.pk, plan, 0, True)
                advance(self.operator, self.model.pk, plan, 1, True)
                self.assertTrue(data["finished"])
                self.assertEqual(data["facts"], {})
                self.assertEqual(http.call_count, 1)
        self.assertEqual(safe_error(400, GENERIC, "http", {}).code, "http")
        exc = safe_error(
            400,
            {
                "error": {
                    "param": "reasoning_effort",
                    "message": "must be one of ['high', 'secret']",
                }
            },
            "http",
            {"x-api-key": "secret"},
        )
        self.assertEqual((exc.code, exc.allowed), ("parameter", ("high",)))
        self.assertEqual(
            safe_error(
                429, {"error": {"code": "insufficient_quota"}}, "rate_limit", {}
            ).code,
            "credit",
        )

    def test_probe_admin_consent_csrf_budgets_and_destination(self):
        for cap, budget in [(257, 1024), (64, 100)]:
            with self.assertRaises(ValidationError):
                plan_for(self.model, ["router_effort"], ["low"], cap, budget)
        with self.assertRaises(ValidationError):
            plan_for(
                self.model, ["router_effort", "native_effort"], list("abcd"), 16, 1024
            )
        url = f"/admin/portal/languagemodel/{self.model.pk}/verify-reasoning/"
        self.client.force_login(self.user)
        self.assertNotEqual(self.client.get(url).status_code, 200)
        admin = self.operator
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(admin)
        browser.get(url)
        config = {
            "contracts": ["native_effort"],
            "efforts": "low",
            "cap": 64,
            "budget": 256,
        }
        self.assertEqual(browser.post(url, config).status_code, 403)
        csrf = {"HTTP_X_CSRFTOKEN": browser.cookies["csrftoken"].value}
        with patch("portal.probing.read_json", return_value=ANSWER) as http:
            preview = browser.post(url, config, **csrf)
            ticket = preview.context["ticket"]
            browser.post(url, {"ticket": ticket, "step": 0}, **csrf)
            self.assertEqual(http.call_count, 0)
            browser.post(url, {"ticket": ticket, "step": 0, "consent": "yes"}, **csrf)
            self.assertEqual(http.call_count, 1)
        self.conn.base_url = "http://169.254.169.254"
        self.conn.save()
        self.model.refresh_from_db()
        with override_settings(DISCOVERY_LOCAL_ORIGINS=set()):
            plan = plan_for(self.model, ["native_effort"], ["low"], 64, 256)
            self.assertEqual(
                advance(self.operator, self.model.pk, plan, 0, True)["rows"][0]["code"],
                "destination",
            )

    def test_reset_requires_confirmation_keeps_operational_settings(self):
        admin = self.operator
        self.client.force_login(admin)
        self.model.auto_thinking = False
        self.model.canonical_provider, self.model.canonical_model = "manual", "m"
        self.model.capability_overrides = {"vision": True}
        self.model.save()
        url = f"/admin/portal/languagemodel/{self.model.pk}/reset-capabilities/"
        with patch("portal.probing.read_json") as fetch:
            self.assertContains(self.client.get(url), "شناسایی خودکار")
            self.assertEqual(self.client.post(url, {"confirm": "yes"}).status_code, 302)
            fetch.assert_not_called()
        self.model.refresh_from_db()
        self.assertTrue(self.model.auto_thinking)
        self.assertEqual(self.model.canonical_model, "")
        self.assertEqual(self.model.capability_overrides, {})
        self.assertEqual(self.model.output_price_per_million_rial, 1000000)
        self.assertIsNotNone(self.model.capability_reviewed_at)

    def test_combined_context_and_credit_cap_settles_the_same_reservation(self):
        from .services import finish_reply
        from .tokens import Usage

        chat = Conversation.objects.create(user=self.user, title="limited")
        change_credit(self.user.pk, "grant", 100, "fixture", "test")
        self.model.context_window = self.model.max_output_tokens = 120
        self.model.adaptive_min_output = 5
        self.model.save()
        _, jobs = reserve_turn(self.user, chat, "hello", [self.model.pk])
        job = jobs[0]
        self.assertEqual(job.reply.input_bound, 69)
        self.assertEqual(job.reply.reserved_credit_rial, 100)
        self.assertEqual(_target(job.model, job.messages)[2]["max_tokens"], 31)
        finish_reply(job.reply.pk, "completed", text="4", usage=Usage(10, 2, 12))
        job.reply.refresh_from_db()
        self.assertEqual(job.reply.cost_rial, 12)
        self.assertEqual(job.reply.reserved_credit_rial, 0)
        self.user.account.refresh_from_db()
        self.assertEqual(self.user.account.credit_reserved_rial, 0)

    def test_declared_budget_and_independent_nested_wire(self):
        facts = provider_facts(
            {
                "reasoning": {
                    "supported": True,
                    "mandatory": False,
                    "can_disable": True,
                    "supported_efforts": ["shallow", "thorough"],
                    "default_effort": "shallow",
                    "budget_tokens": {"min": 8, "max": 80, "default": 24},
                }
            },
            "compatible",
        )
        self.assertEqual(facts["efforts"], ["shallow", "thorough"])
        self.assertNotIn("wire", facts)
        self.assertEqual(facts["budget_tokens"], {"min": 8, "max": 80})
        self.assertEqual(facts["default_budget"], 24)

    def test_dynamic_context_pricing_and_wire_use_same_limit(self):
        chat = Conversation.objects.create(user=self.user, title="dynamic")
        change_credit(self.user.pk, "grant", 1000000, "fixture", "test")
        self.model.context_window = self.model.max_output_tokens = (
            self.model.provider_output_limit
        ) = 256
        self.model.save()
        turn, jobs = reserve_turn(self.user, chat, "hello", [self.model.pk])
        job = jobs[0]
        reply = turn.replies.get()
        limit = 256 - reply.input_bound
        self.assertGreater(limit, 0)
        self.assertEqual(_target(job.model, job.messages)[2]["max_tokens"], limit)
        self.assertEqual(
            reply.reserved_credit_rial,
            calculate_cost(reply.input_bound, limit, 1000000, 1000000),
        )
        self.model.context_window = 64
        self.model.save()
        chat = Conversation.objects.create(user=self.user, title="full")
        with self.assertRaises(AdmissionError):
            reserve_turn(self.user, chat, "too long", [self.model.pk])
        self.assertFalse(chat.messages.exists())


class ConcurrentProbeTests(TransactionTestCase):
    def test_second_operator_cannot_repeat_an_inflight_step(self):
        conn = ModelConnection.objects.create(
            name="parallel", base_url="https://test.example", api_key_env=""
        )
        model = LanguageModel.objects.create(
            name="model",
            model_id="m",
            connection=conn,
            provider="openai",
            input_price_per_million_rial=0,
            output_price_per_million_rial=0,
        )
        operator = get_user_model().objects.create_superuser("tester")
        plan = plan_for(model, ["native_effort"], ["new"], 32, 128)
        started, release = Event(), Event()

        def block(*args):
            started.set()
            self.assertTrue(release.wait(10))
            return {"code": "accepted", "status": 200, "formats": []}

        def worker():
            try:
                return advance(operator, model.pk, plan, 0, True)
            finally:
                connections.close_all()

        with (
            patch("portal.probing.observe", side_effect=block) as http,
            ThreadPoolExecutor(max_workers=1) as pool,
        ):
            first = pool.submit(worker)
            try:
                self.assertTrue(started.wait(10))
                with self.assertRaises(ValidationError):
                    advance(operator, model.pk, plan, 0, True)
            finally:
                release.set()
            first.result(timeout=10)
            self.assertEqual(len(advance(operator, model.pk, plan, 0, True)["rows"]), 1)
            self.assertEqual(http.call_count, 1)
