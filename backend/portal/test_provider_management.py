"""Contract tests using synthetic, provider-shaped responses only."""

from io import StringIO
from unittest.mock import patch

from cryptography.fernet import Fernet
from django.contrib.admin.models import LogEntry
from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.test import TestCase, SimpleTestCase, override_settings
from rest_framework.test import APIClient

from .adapters import normalize
from .capabilities import runtime_model
from .credentials import unseal
from .discovery import listing
from .discovery_http import DiscoveryError
from .identity import IdentityIndex, artwork
from .models import ModelConnection, LanguageModel, Conversation, Message
from .providers import _target
from .registry import update_inventory

KEY = Fernet.generate_key().decode()
SECRET = "synthetic-provider-secret"
PATH = "/api/admin/providers/"
CONFIG = {
    "preset": "nvidia",
    "name": "NVIDIA",
    "base_url": "https://integrate.api.nvidia.com/v1",
    "api_key": SECRET,
}
ROWS = [
    {
        "id": "google/gemma-3-12b-it",
        "capabilities": {"vision": True, "tool_calling": False},
        "context_length": 4096,
    },
    {"id": "nvidia/nv-embed-v1", "type": "embedding"},
    {"id": "opaque"},
]


class AdapterTests(SimpleTestCase):
    def test_normalization_and_host_boundary(self):
        for kind, base, expected in [
            ("openai", "/v1/models/", "/v1"),
            ("compatible", "/tenant/models", "/tenant"),
            ("gemini", "/v1beta/openai/chat/completions", "/v1beta"),
            ("azure", "/openai/v1/", "/openai/v1"),
            ("azure", "", "/openai/v1"),
            ("ollama", "/api/tags", "/v1"),
            ("lmstudio", "/api/v1/models", "/v1"),
            ("openrouter", "/api/v1/models/user", "/api/v1"),
        ]:
            host = "https://gateway.example"
            self.assertEqual(normalize(host + base, kind), host + expected)
        for url in [
            "file:///etc/hosts",
            "https://u@bad.example",
            "https://api.example/?key=s",
            "https://api.example/#anchor",
        ]:
            with self.assertRaises(ValidationError):
                normalize(url, "compatible")

    def connection(self, kind):
        return ModelConnection(
            pk=2,
            name=kind,
            discovery_type=kind,
            api_key_env="LLM_SAMPLE_API_KEY",
            base_url=normalize("https://gateway.example", kind),
        )

    @patch.dict("os.environ", {"LLM_SAMPLE_API_KEY": SECRET})
    def test_gemini_pages_modalities_and_chat_resource(self):
        conn = self.connection("gemini")
        pages = [
            {
                "models": [
                    {
                        "name": "models/chat",
                        "displayName": "Chat",
                        "inputTokenLimit": 321,
                        "outputTokenLimit": 80,
                        "supportedGenerationMethods": ["generateContent"],
                    }
                ],
                "nextPageToken": "cursor",
            },
            {
                "models": [
                    {
                        "name": "models/embed",
                        "supportedGenerationMethods": ["embedContent"],
                    }
                ]
            },
        ]
        with patch("portal.discovery.read_json", side_effect=pages) as read:
            entries, *_ = listing(conn)
        self.assertEqual(entries["models/chat"][1]["max_input_tokens"], 321)
        self.assertTrue(entries["models/embed"][1]["embedding"])
        self.assertEqual(read.call_args.kwargs["params"]["pageToken"], "cursor")
        self.assertEqual(read.call_args.args[1], {"x-goog-api-key": SECRET})
        url, headers, payload = _target(
            LanguageModel(provider="openai", model_id="models/chat", connection=conn),
            [],
        )
        self.assertEqual(url, "https://gateway.example/v1beta/openai/chat/completions")
        self.assertEqual(headers["Authorization"], "Bearer " + SECRET)
        self.assertEqual(payload["model"], "chat")
        with (
            patch("portal.discovery.read_json", return_value=pages[0]),
            self.assertRaises(DiscoveryError) as err,
        ):
            listing(conn)
        self.assertEqual(err.exception.code, "pagination")

    @patch.dict("os.environ", {"LLM_SAMPLE_API_KEY": SECRET})
    def test_anthropic_azure_and_pagination_safety(self):
        pages = [
            {
                "data": [{"id": "a", "display_name": "Alpha"}],
                "has_more": True,
                "last_id": "a",
            },
            {"data": [{"id": "b"}], "has_more": False},
        ]
        with patch("portal.discovery.read_json", side_effect=pages) as read:
            entries, *_ = listing(self.connection("anthropic"))
        self.assertEqual(entries["a"][0], "Alpha")
        self.assertEqual(
            read.call_args.args[1],
            {"x-api-key": SECRET, "anthropic-version": "2023-06-01"},
        )
        self.assertEqual(read.call_args.kwargs["params"]["after_id"], "a")
        with (
            patch(
                "portal.discovery.read_json",
                return_value={"data": [], "nextLink": "https://unrelated.example"},
            ) as read,
            self.assertRaises(DiscoveryError),
        ):
            listing(self.connection("azure"))
        self.assertEqual(read.call_count, 1)
        self.assertEqual(read.call_args.args[1], {"api-key": SECRET})

    def test_identity_types_and_artwork(self):
        index = IdentityIndex(
            {
                "models.dev": {
                    "deepseek": {"deepseek-v3": {"reasoning": False}, "m-3.1": {}}
                }
            }
        )
        self.assertEqual(index.match("deepseek-ai/DeepSeek-V3")[0]["status"], "alias")
        for value in (
            "deepseek-v3-instruct",
            "deepseek-v3-q4",
            "deepseek-v3-vision",
            "deepseek-v3-thinking",
            "m-31",
        ):
            self.assertEqual(index.match(value)[0]["status"], "unknown")
        for mid, logo in [
            ("google/gemma-3", "gemma"),
            ("moonshotai/kimi-k2", "kimi"),
            ("qwen/qwen3", "qwen"),
            ("meta/llama-3", "meta"),
        ]:
            self.assertEqual(artwork(mid, {}, "nvidia")[2], logo)


@override_settings(LLM_CREDENTIAL_KEYS=[KEY], DISCOVERY_REGISTRY_OFFLINE=True)
class WorkspaceTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("operator")
        self.member = User.objects.create_user("member")
        self.client = APIClient()
        self.client.force_login(self.admin)
        self.read = self.enterContext(
            patch("portal.discovery.read_json", return_value={"data": ROWS})
        )

    def post(self, action, status=200, **body):
        response = self.client.post(PATH, {"action": action, **body}, format="json")
        self.assertEqual(response.status_code, status, response.content[:200])
        self.assertNotIn(SECRET, response.content.decode())
        return response.json()

    def create(self):
        pk = self.post("save", config=CONFIG)["id"]
        self.post("sync", id=pk)
        return ModelConnection.objects.get(pk=pk)

    @patch("portal.probing.read_json")
    def test_explicit_non_chat_checks(self, read):
        conn = self.create()
        model = conn.models.get(model_id="nvidia/nv-embed-v1")
        info = self.client.get(PATH, {"model": model.pk}).json()
        self.assertTrue(info["check_available"])
        args = dict(
            id=conn.pk,
            model_pk=model.pk,
            version=info["check_version"],
            kind="embedding",
        )
        self.post("probe", 400, **args)
        read.assert_not_called()
        read.return_value = {"data": [{"embedding": [0.1, 0.2]}]}
        self.assertEqual(self.post("probe", consent=True, **args), {"accepted": True})
        self.assertEqual(read.call_args.args[0], conn.base_url + "/embeddings")
        self.assertEqual(
            read.call_args.kwargs["payload"],
            {"input": "Hello", "model": model.model_id},
        )
        model.metadata_overrides = {"model_type": "moderation"}
        model.save()
        self.post("probe", 400, consent=True, **args)
        self.assertEqual(read.call_count, 1)
        args["kind"] = "moderation"
        read.return_value = {"results": [{"flagged": False}]}
        self.post("probe", consent=True, **args)
        self.assertEqual(read.call_args.args[0], conn.base_url + "/moderations")
        read.side_effect = DiscoveryError("rate_limit", 429)
        self.assertEqual(
            self.post("probe", 400, consent=True, **args)["code"], "rate_limit"
        )
        model.refresh_from_db()
        self.assertFalse(model.probe_data)
        self.assertFalse(model.enabled)

    def test_secure_preview_and_rotation(self):
        self.client.force_login(self.member)
        self.assertEqual(self.client.get(PATH).status_code, 403)
        self.post("preview", 403, config=CONFIG)
        self.read.assert_not_called()
        self.client.force_login(self.admin)
        with override_settings(LLM_CREDENTIAL_KEYS=[]):
            self.post("save", 400, config=CONFIG)
        before = ModelConnection.objects.count()
        response = self.post("preview", config=CONFIG)
        self.assertEqual(response["summary"]["total"], 3)
        self.assertEqual(ModelConnection.objects.count(), before)
        self.assertFalse(LanguageModel.objects.exists())
        conn = self.create()
        self.assertNotIn(SECRET, conn.encrypted_key)
        self.assertEqual(unseal(conn), SECRET)
        self.assertEqual(
            _target(conn.models.first(), [])[1]["Authorization"], "Bearer " + SECRET
        )
        response = self.client.get(PATH)
        self.assertNotIn(SECRET, response.content.decode())
        self.assertNotIn(conn.encrypted_key, response.content.decode())
        self.assertIn("no-store", response["Cache-Control"])
        info = next(c for c in response.json()["connections"] if c["id"] == conn.pk)
        moved = {"base_url": "https://other.example/v1"}
        self.post("preview", 400, id=conn.pk, version=info["version"], config=moved)
        self.post("save", 400, id=conn.pk, version=info["version"], config=moved)
        conn.base_url = moved["base_url"]
        with self.assertRaises(ValidationError):
            unseal(conn)
        new_key = Fernet.generate_key().decode()
        with override_settings(LLM_CREDENTIAL_KEYS=[new_key, KEY]):
            call_command("rotate_provider_keys", stdout=StringIO())
        conn.refresh_from_db()
        with override_settings(LLM_CREDENTIAL_KEYS=[new_key]):
            self.assertEqual(unseal(conn), SECRET)
            self.post(
                "save",
                id=conn.pk,
                version=info["version"],
                config={**moved, "api_key": "replacement"},
            )
            conn.refresh_from_db()
            self.assertEqual(unseal(conn), "replacement")
            self.post(
                "save",
                400,
                id=conn.pk,
                version=info["version"],
                config={"remove_key": True},
            )
            info = next(
                c
                for c in self.client.get(PATH).json()["connections"]
                if c["id"] == conn.pk
            )
            self.post(
                "save", id=conn.pk, version=info["version"], config={"remove_key": True}
            )
        conn.refresh_from_db()
        self.assertFalse(conn.encrypted_key)
        self.assertNotIn(SECRET, repr(list(LogEntry.objects.values())))

    def test_sync_preserves_configured_usd_tariff(self):
        conn = self.create()
        model = conn.models.get(model_id=ROWS[0]["id"])
        self.post(
            "model",
            id=conn.pk,
            model_pk=model.pk,
            model={
                "name": "Paid",
                "model_id": model.model_id,
                "enabled": True,
                "pricing_currency": "USD",
                "input_price_per_million_usd": "2",
                "output_price_per_million_usd": "8",
                "markup_percent": "10",
            },
        )
        self.read.return_value = {"data": [{**ROWS[0], "pricing": {"input": "99"}}]}
        self.post("sync", id=conn.pk)
        model.refresh_from_db()
        self.assertEqual(
            (
                model.pricing_currency,
                model.input_price_per_million_usd,
                model.output_price_per_million_usd,
                model.markup_percent,
            ),
            ("USD", 2, 8, 10),
        )

    def test_nvidia_publish_reconcile_history_and_reset(self):
        snap = update_inventory(
            "models.dev",
            {
                "google": {
                    "models": {
                        "gemma-3-12b-it": {
                            "name": "Gemma",
                            "tool_call": True,
                            "cost": {"input": 1.2},
                            "limit": {"output": 1024},
                        }
                    }
                }
            },
        )
        self.assertEqual(len(snap.version), 64)
        conn = self.create()
        model = conn.models.get(model_id=ROWS[0]["id"])
        vector = conn.models.get(model_id=ROWS[1]["id"])
        self.assertFalse(runtime_model(vector).can_chat)
        self.assertFalse(runtime_model(model).catalog_facts["tool_calling"])
        self.assertIsNone(runtime_model(model).catalog_facts.get("pdf_input"))
        self.post("publish", 400, id=conn.pk, enabled=True, models=[model.pk])
        edit = {
            "model_id": model.model_id,
            "name": "Custom",
            "enabled": True,
            "metadata": {"family": "Alias", "logo_key": "gemma"},
            "flags": {"vision": False},
            "input_price_per_million_rial": 12,
            "output_price_per_million_rial": 34,
            "add_accounts": [self.member.account.pk],
        }
        self.post("model", id=conn.pk, model_pk=model.pk, model=edit)
        vector.input_price_per_million_rial = vector.output_price_per_million_rial = 0
        vector.save()
        self.post(
            "publish", 400, id=conn.pk, enabled=True, models=[model.pk, vector.pk]
        )
        chat = Conversation.objects.create(user=self.member, title="keep")
        msg = Message.objects.create(
            conversation=chat, role="assistant", content="keep", model=model
        )
        self.read.return_value = {
            "data": [{**ROWS[0], "context_length": 8192}, ROWS[1]]
        }
        result = self.post("sync", id=conn.pk)
        self.assertEqual((result["updated"], result["absent"]), (1, 1))
        self.assertEqual(self.post("sync", id=conn.pk)["unchanged"], 2)
        self.assertTrue(conn.models.get(model_id="opaque").missing_since)
        self.assertEqual(conn.models.count(), 3)
        model.refresh_from_db()
        self.assertEqual(msg.model_id, model.pk)
        self.assertEqual(model.input_price_per_million_rial, 12)
        self.assertEqual(model.name, "Custom")
        self.client.force_login(self.member)
        catalog = self.client.get("/api/models/?catalog=1").json()
        self.assertEqual(len(catalog), 1)
        row = catalog[0]
        self.assertEqual(
            (row["logo_key"], row["family"], row["capabilities"]["vision"]),
            ("gemma", "Alias", False),
        )
        self.assertNotIn("pricing", repr(row))
        self.assertNotIn("base_url", repr(row))
        self.client.force_login(self.admin)
        self.post("model", id=conn.pk, model_pk=model.pk, model={**edit, "reset": True})
        model.refresh_from_db()
        self.assertEqual(model.name, "Gemma")
        self.assertTrue(runtime_model(model).catalog_facts["vision"])
        self.read.side_effect = DiscoveryError("rate_limit", 429)
        self.post("sync", 400, id=conn.pk)
        self.assertEqual(conn.sync_history.latest("pk").summary["code"], "rate_limit")
        self.assertTrue(conn.models.get(pk=model.pk).enabled)

    def test_partial_and_disjoint_catalog_do_not_mark_missing(self):
        conn = self.create()
        for data in ([], [ROWS[0], None], [{"id": "unexpected"}]):
            self.read.return_value = {"data": data}
            self.post("sync", id=conn.pk)
            self.assertFalse(conn.models.filter(missing_since__isnull=False).exists())
        self.post(
            "model",
            id=conn.pk,
            model={
                "model_id": "private",
                "name": "Private",
                "enabled": False,
                "metadata": {"input_modalities": ["image", "text"]},
            },
        )
        self.assertTrue(
            runtime_model(conn.models.get(model_id="private")).catalog_facts["vision"]
        )

    def test_large_router_catalog_and_query_count(self):
        rows = [
            {
                "id": f"lab/private-{i}",
                "supported_parameters": ["tools", "reasoning"],
                "architecture": {
                    "input_modalities": ["text", "image", "audio", "video"],
                    "output_modalities": ["text"],
                },
                "top_provider": {"max_completion_tokens": 256},
            }
            for i in range(500)
        ]
        self.read.return_value = {"data": rows}
        pk = self.post(
            "save",
            config={
                "name": "Router",
                "base_url": "https://router.example/api/v1",
                "discovery_type": "openrouter",
            },
        )["id"]
        self.assertEqual(self.post("sync", id=pk)["added"], 500)
        self.client = (
            APIClient()
        )  # isolate data queries from the existing login session
        self.client.force_authenticate(self.admin)
        with self.assertNumQueries(3):
            result = self.client.get(PATH + "?connection=" + str(pk)).json()
        self.assertEqual(len(result["models"]), 500)
        self.assertTrue(result["models"][0]["capabilities"]["multimodal_input"])
        self.assertEqual(result["models"][0]["specs"]["max_output_tokens"], 256)

    def test_bundled_reference_and_direct_restriction(self):
        self.read.return_value = {
            "data": [
                {
                    "id": "google/gemma-3-12b-it",
                    "supported_endpoints": ["/v1/embeddings"],
                }
            ]
        }
        conn = self.create()
        model = conn.models.get()
        self.assertEqual(
            model.discovery_data["registry_sources"]["family"], "models.dev (local)"
        )
        self.assertEqual(model.name, "Gemma 3 12B IT")
        self.assertFalse(runtime_model(model).can_chat)
        self.post(
            "model",
            400,
            id=conn.pk,
            model_pk=model.pk,
            model={
                "model_id": model.model_id,
                "name": "blocked",
                "enabled": True,
                "flags": {"chat_completions": True},
                "metadata": {"model_type": "chat"},
                "input_price_per_million_rial": 1,
                "output_price_per_million_rial": 2,
            },
        )


class InferenceNetworkTests(SimpleTestCase):
    async def test_pins_vetted_ip_and_rejects_mixed_dns(self):
        import httpx
        from unittest.mock import AsyncMock
        from .discovery_http import PinnedTransport

        safe = (2, 1, 6, "", ("8.8.8.8", 443))
        private = (2, 1, 6, "", ("127.0.0.1", 443))
        with (
            patch("socket.getaddrinfo", side_effect=[[safe], [safe, private]]) as dns,
            patch.object(
                httpx.AsyncHTTPTransport, "handle_async_request", new_callable=AsyncMock
            ) as send,
        ):
            async with PinnedTransport() as transport:
                req = httpx.Request("POST", "https://api.example/chat/completions")
                await transport.handle_async_request(req)
                self.assertEqual(req.url.host, "8.8.8.8")
                self.assertEqual(req.headers["host"], "api.example")
                self.assertEqual(req.extensions["sni_hostname"], "api.example")
                with self.assertRaises(httpx.ConnectError):
                    await transport.handle_async_request(
                        httpx.Request("POST", "https://api.example/chat/completions")
                    )
                self.assertEqual(dns.call_count, 2)
                self.assertEqual(send.await_count, 1)
