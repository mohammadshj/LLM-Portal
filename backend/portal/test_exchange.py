"""Offline feed, accounting and authorization contracts."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from threading import Event
from unittest.mock import patch

import httpx
from django.contrib.admin.models import LogEntry
from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.db import connection, connections
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import ValidationError as Rejected

from . import billing, exchange_rate as fx, pricing
from .models import (
    SystemSettings,
    LanguageModel,
    ExchangeRate,
    Conversation,
    CreditTransaction,
    RateApproval,
)
from .services import reserve_turn, finish_reply
from .tokens import Usage

PATH = "/api/admin/exchange-rate/"


def feed(now, price=150000, **changes):
    stamp = now.isoformat()
    return {
        "data": [
            dict(symbol="USDT", price=123),
            {
                **dict(
                    symbol="USD_IRR_FREE",
                    currency="IRT",
                    unit_size=1,
                    price=price,
                    timestamp=stamp,
                    checked_at=stamp,
                    stale=False,
                    quality=[],
                ),
                **changes,
            },
        ],
        "meta": dict(unit="toman", published_at=stamp, stale=False),
    }


def quote(now, price=150000):
    return fx.parse(json.dumps(feed(now, price)), fx.options(fx.ExchangeState()))


@override_settings(EXCHANGE_RATE_ENABLED=True)
class RateTests(TestCase):
    def setUp(self):
        self.now = timezone.now() - timedelta(minutes=10)
        self.admin = User.objects.create_superuser("operator")
        self.client = APIClient()
        self.client.force_login(self.admin)

    def send(self, action, **kw):
        return self.client.post(
            PATH, dict(action=action, confirm=True, **kw), format="json"
        )

    def refresh(self, *args):
        with patch.object(fx, "download", return_value=quote(*args)):
            return fx.refresh()

    def test_strict_feed(self):
        config = fx.options(fx.ExchangeState())
        data = feed(self.now)
        price = fx.parse(json.dumps(data), config)
        self.assertEqual(price.rate_rial_per_usd, 1500000)
        invalid = [
            {},
            None,
            {"data": [], "meta": data["meta"]},
            {**data, "data": data["data"] * 2},
        ]
        for v in [0, -5, True, "150000", None, float("nan"), float("inf"), 1e20, 1e-10]:
            invalid.append(feed(self.now, v))
        for key, v in [
            ("symbol", "USD_IRR"),
            ("currency", "IRR"),
            ("unit_size", True),
            ("unit_size", 10),
            ("stale", True),
            ("quality", ["suspicious"]),
            ("timestamp", "bad"),
            ("checked_at", "2026-01-01T10:00:00"),
            ("timestamp", (self.now + timedelta(seconds=1)).isoformat()),
        ]:
            invalid.append(feed(self.now, **{key: v}))
        for key, v in [("stale", True), ("unit", "rial"), ("published_at", "invalid")]:
            invalid.append({**data, "meta": {**data["meta"], key: v}})
        invalid.extend(
            [feed(self.now + timedelta(days=1)), feed(self.now - timedelta(hours=2))]
        )
        for item in ["{", *map(json.dumps, invalid)]:
            with self.subTest(payload=item), self.assertRaises(ValidationError):
                fx.parse(item, config)

    def test_fresh_publication_keeps_old_market_quote_valid(self):
        state = fx.locked_state()
        state.preferences = {"quote_seconds": 21600, "publication_seconds": 3600}
        state.save()
        config = fx.options(state)
        self.assertNotIn("quote_seconds", config)
        market = self.now - timedelta(days=7)
        payload = json.dumps(feed(self.now, timestamp=market.isoformat()))
        rate = fx.parse(payload, config)
        with patch.object(fx, "download", return_value=rate):
            self.assertEqual(fx.refresh(), "ok")
        expires = self.now + timedelta(hours=1)
        self.assertEqual(fx.current().source_timestamp, market)
        self.assertEqual(fx.expiry(rate, config), expires)
        self.assertIsNone(fx.current(now=expires))
        with self.assertRaises(ValidationError):
            fx.parse(payload, config, now=expires)

    def test_bounded_http(self):
        config = fx.options(fx.ExchangeState())
        for status, attempts in [
            (500, 3),
            (429, 3),
            (302, 1),
            (401, 1),
            (200, 1),
            (0, 3),
        ]:
            calls = []

            def handle(req):
                calls.append(req)
                self.assertEqual(str(req.url), fx.URL)
                self.assertFalse(req.content)
                self.assertNotIn("Authorization", req.headers)
                if not status:
                    raise httpx.ReadTimeout("private error")
                return httpx.Response(status, content=b"X" * 262145)

            client = httpx.Client(transport=httpx.MockTransport(handle))
            with (
                patch.object(httpx, "Client", return_value=client),
                patch.object(fx.time, "sleep"),
            ):
                with self.assertRaises(ValidationError):
                    fx.download(config)
            self.assertEqual(len(calls), attempts)

    def test_deduplication_regression_outage_and_expiry(self):
        self.assertEqual(self.refresh(self.now), "ok")
        self.assertEqual(self.refresh(self.now), "ok")
        self.assertEqual(ExchangeRate.objects.count(), 1)
        self.assertEqual(self.refresh(self.now - timedelta(minutes=1)), "failed")
        with patch.object(fx, "download", side_effect=httpx.ConnectError("sensitive")):
            self.assertEqual(fx.refresh(), "failed")
        state = fx.read_state()
        self.assertNotIn("sensitive", repr(state.errors))
        self.assertEqual(fx.current().source_timestamp, self.now)
        self.assertIsNone(fx.current(now=self.now + timedelta(minutes=90)))
        self.assertEqual(fx.refresh(scheduled=True), "waiting")

    def test_manual_policy_and_approval(self):
        self.refresh(self.now)
        until = timezone.now() + timedelta(minutes=15)
        self.assertEqual(
            self.send(
                "manual", toman="0", reason="test", valid_until=until
            ).status_code,
            400,
        )
        self.assertEqual(
            self.send(
                "manual", toman="155000", reason="test", valid_until=until
            ).status_code,
            200,
        )
        for _ in range(2):
            self.assertEqual(
                self.refresh(self.now + timedelta(minutes=1), 200000), "review"
            )
        self.assertEqual(fx.current().rate_rial_per_usd, 1550000)
        self.assertEqual(fx.current(now=until).rate_rial_per_usd, 1500000)
        self.assertIsNone(fx.current(now=until + timedelta(days=1)))
        pending = fx.read_state().pending
        self.assertEqual(self.send("approve", id=pending.pk + 1).status_code, 400)
        self.assertEqual(self.send("approve", id=pending.pk).status_code, 200)
        self.assertEqual(RateApproval.objects.get().actor, self.admin)
        self.assertTrue(fx.current().is_manual)
        self.assertEqual(self.send("auto").status_code, 200)
        self.assertEqual(fx.current().rate_rial_per_usd, 2000000)
        self.assertEqual(
            self.client.get(PATH + "?kind=review&size=1").json()["history"]["count"], 1
        )
        settings = fx.options(fx.read_state())
        self.assertEqual(
            self.send("settings", **{**settings, "refresh_seconds": 0}).status_code, 400
        )
        self.assertEqual(
            self.send("settings", **{**settings, "refresh_seconds": 100}).status_code,
            200,
        )
        self.assertEqual(fx.options(fx.read_state())["refresh_seconds"], 100)
        self.assertEqual(LogEntry.objects.filter(user=self.admin).count(), 4)

    def test_staff_and_csrf(self):
        for staff in [False, True]:
            u = User.objects.create_user(str(staff), is_staff=staff)
            self.client.force_login(u)
            self.assertEqual(self.client.get(PATH).status_code, 403)
            self.assertEqual(self.send("auto").status_code, 403)
        self.client = APIClient(enforce_csrf_checks=True)
        self.client.force_login(self.admin)
        self.assertEqual(self.send("auto").status_code, 403)


class LeaseTests(TransactionTestCase):
    @override_settings(EXCHANGE_RATE_ENABLED=True)
    def test_concurrent_worker_no_transaction_across_network(self):
        entered = Event()
        release = Event()

        def fetch(_):
            self.assertFalse(connection.in_atomic_block)
            entered.set()
            release.wait(5)
            return quote(timezone.now())

        def first():
            try:
                return fx.refresh()
            finally:
                connections.close_all()

        with (
            patch.object(fx, "download", side_effect=fetch) as mocked,
            ThreadPoolExecutor(1) as pool,
        ):
            result = pool.submit(first)
            try:
                self.assertTrue(entered.wait(5))
                self.assertEqual(fx.refresh(), "busy")
            finally:
                release.set()
            self.assertEqual(result.result(), "ok")
            self.assertEqual(mocked.call_count, 1)


class PricingTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("client")
        self.actor = User.objects.create_superuser("admin")
        self.chat = Conversation.objects.create(user=self.user, title="test")
        self.model = LanguageModel.objects.create(
            name="A",
            provider="demo",
            model_id="a",
            pricing_currency="USD",
            input_price_per_million_usd=2,
            output_price_per_million_usd=8,
            max_output_tokens=1500,
        )
        self.user.account.allowed_models.add(self.model)
        billing.change_credit(self.user.pk, "grant", 1000000, "first", "test")
        self.client = APIClient()
        self.client.force_login(self.user)

    def manual(self, price):
        fx.update_policy(
            self.actor,
            "manual",
            dict(
                toman=Decimal(price),
                reason="test",
                valid_until=timezone.now() + timedelta(hours=1),
            ),
        )

    def reserve(self):
        return reserve_turn(self.user, self.chat, "a" * 2000, [self.model.pk])

    def test_price_examples_and_rounding(self):
        for markup, expected in [(0, 18000), (10, 19800)]:
            prices = [pricing.convert(v, Decimal(1500000), markup) for v in [2, 8]]
            self.assertEqual(billing.calculate_cost(2000, 1000, *prices), expected)
        self.assertEqual(pricing.convert(Decimal("0.00000001"), Decimal(1500000), 0), 1)
        with self.assertRaises(ValidationError):
            pricing.convert(10**9, Decimal(1500000), 0)

    def test_no_rate_rejects_before_reservation_and_free_fallback(self):
        with self.assertRaises(Rejected):
            self.reserve()
        self.assertFalse(self.chat.messages.exists())
        row = self.client.get("/api/models/?catalog=1").json()[0]
        self.assertFalse(row["available"])
        self.assertTrue(row["pricing_blocked"])
        self.assertIsNone(row["input_price_per_million_rial"])
        self.assertEqual(self.user.account.credit_reserved_rial, 0)
        self.model.input_price_per_million_usd = (
            self.model.output_price_per_million_usd
        ) = 0
        self.model.save()
        self.assertEqual(self.reserve()[1][0].reply.reserved_credit_rial, 0)

    def test_snapshot_settlement_refund_and_deletion(self):
        self.manual(150000)
        row = self.client.get("/api/models/?catalog=1").json()[0]
        self.assertEqual(row["input_price_per_million_rial"], 3000000)
        self.assertNotIn("markup", repr(row))
        self.assertNotIn("input_price_per_million_usd", repr(row))
        _, jobs = self.reserve()
        reply = jobs[0].reply
        self.assertGreaterEqual(reply.reserved_credit_rial, 18000)
        self.manual(155000)
        self.model.markup_percent = 10
        self.model.input_price_per_million_usd = 9
        self.model.save()
        for _ in range(2):
            finish_reply(reply.pk, "completed", "ok", Usage(2000, 1000, 3000, 600))
        tx = CreditTransaction.objects.get(kind="usage")
        self.assertEqual(
            (tx.amount_rial, tx.raw_cost_usd, tx.raw_cost_rial),
            (-18000, Decimal(".012"), 18000),
        )
        self.assertEqual(tx.exchange_rate_snapshot_rial, 1500000)
        self.assertEqual(tx.exchange_rate_id, reply.exchange_rate_id)
        self.chat.delete()
        tx.refresh_from_db()
        self.assertEqual(tx.input_price_usd_snapshot, 2)
        billing.change_credit(
            self.user.pk, "refund", 18000, "refund", "test", self.actor, tx.pk
        )
        self.user.account.refresh_from_db()
        self.assertEqual(self.user.account.credit_used_rial, 0)
        self.assertNotIn(
            "raw_cost_usd",
            str(self.client.get("/api/credits/transactions/report/").content),
        )
        self.client.force_login(self.actor)
        detail = self.client.get(f"/api/admin/transactions/{tx.pk}/").json()
        self.assertEqual(Decimal(detail["raw_cost_usd"]), Decimal(".012"))
        csv = b"".join(
            self.client.get(
                "/api/admin/billing/transactions/?export=csv"
            ).streaming_content
        ).decode()
        self.assertIn("0.012", csv)

    def test_cached_price_raw_cost_and_markup_are_frozen(self):
        self.manual(150000)
        self.model.cached_input_price_per_million_usd = Decimal("0.5")
        self.model.markup_percent = 10
        self.model.save()
        row = self.client.get("/api/models/").json()[0]
        self.assertEqual(row["cached_input_price_per_million_rial"], 825000)
        self.assertNotIn("cached_input_price_per_million_usd", row)
        reply = self.reserve()[1][0].reply
        self.model.cached_input_price_per_million_usd = 0
        self.model.save()
        finish_reply(reply.pk, "completed", "ok", Usage(2000, 1000, 3000, cached=1200))
        tx = CreditTransaction.objects.get(kind="usage")
        self.assertEqual(tx.cached_input_price_usd_snapshot, Decimal("0.5"))
        self.assertEqual(tx.cached_input_price_snapshot_rial, 825000)
        self.assertEqual(tx.raw_cost_usd, Decimal("0.0102"))
        self.assertEqual(tx.raw_cost_rial, 15300)
        self.assertEqual(tx.amount_rial, -16830)

    def test_one_quote_for_comparison(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        self.manual(150000)
        second = LanguageModel.objects.create(
            name="B",
            provider="demo",
            model_id="b",
            pricing_currency="USD",
            input_price_per_million_usd=1,
            output_price_per_million_usd=4,
        )
        self.user.account.allowed_models.add(second)
        with patch.object(fx, "current", wraps=fx.current) as lookup:
            _, jobs = reserve_turn(
                self.user, self.chat, "hello", [self.model.pk, second.pk]
            )
            self.assertEqual(lookup.call_count, 1)
        self.assertEqual(len({j.reply.exchange_rate_id for j in jobs}), 1)

    def test_preview_and_mode_validation(self):
        self.client.force_login(self.actor)
        self.manual(150000)
        preview = self.client.post(
            PATH,
            dict(
                action="preview", confirm=True, incoming="2", outgoing="8",
                cached="0.5", markup="10",
            ),
            format="json",
        )
        self.assertEqual(preview.json()["incoming"], [3000000, 3300000])
        self.assertEqual(preview.json()["cached"], [750000, 825000])

        def edit(**data):
            return self.client.post(
                "/api/admin/providers/",
                dict(
                    action="model",
                    model_pk=self.model.pk,
                    model=dict(name="A", enabled=True, model_id="a", **data),
                ),
                format="json",
            )

        self.assertEqual(edit(pricing_currency="IRT").status_code, 400)
        self.assertEqual(edit(cached_input_toman="1").status_code, 400)
        self.assertEqual(edit(cached_input_price_per_million_usd="-1").status_code, 400)
        self.assertEqual(edit(cached_input_price_per_million_usd="0.1").status_code, 200)
        self.model.refresh_from_db()
        self.assertEqual(self.model.cached_input_price_per_million_usd, Decimal("0.1"))
        self.assertEqual(edit(pricing_currency="USD", input_toman="5").status_code, 400)
        self.assertEqual(
            edit(pricing_currency="USD", markup_percent="1001").status_code, 400
        )
        self.assertEqual(
            edit(
                pricing_currency="IRT", input_toman="0", output_toman="2.5"
            ).status_code,
            200,
        )
        self.model.refresh_from_db()
        self.assertEqual(self.model.output_price_per_million_rial, 25)
        self.assertIsNone(self.model.input_price_per_million_usd)
        self.assertIsNone(self.model.cached_input_price_per_million_usd)
        for price, expected in [("1.2", 12), ("0", 0), (None, None)]:
            self.assertEqual(edit(cached_input_toman=price).status_code, 200)
            self.model.refresh_from_db()
            self.assertEqual(self.model.cached_input_price_per_million_rial, expected)

    def test_expired_quote_and_irt_existence_without_worker(self):
        self.manual(150000)
        self.user.account.refresh_from_db()
        before = billing.balance(self.user.account)
        with patch(
            "portal.exchange_rate.timezone.now",
            return_value=timezone.now() + timedelta(hours=2),
        ):
            with self.assertRaises(Rejected):
                self.reserve()
        self.user.account.refresh_from_db()
        self.assertEqual(before, billing.balance(self.user.account))
        with (
            override_settings(EXCHANGE_RATE_ENABLED=False),
            patch.object(fx, "download") as fetch,
        ):
            self.assertEqual(fx.refresh(), "disabled")
            self.model.pricing_currency = "IRT"
            self.model.input_price_per_million_rial = 1
            self.model.output_price_per_million_rial = 2
            self.model.input_price_per_million_usd = (
                self.model.output_price_per_million_usd
            ) = None
            self.model.save()
            self.assertEqual(self.reserve()[1][0].reply.input_price_snapshot_rial, 1)
            fetch.assert_not_called()

    def test_django_admin_fixed_to_usd_and_back(self):
        self.client.force_login(self.actor)
        path = f"/admin/portal/languagemodel/{self.model.pk}/change/"
        body = dict(
            name="A",
            provider="demo",
            model_id="a",
            context_window=8192,
            max_output_tokens=1500,
            thinking_contract="none",
            output_parameter="max_tokens",
            framing_tokens=32,
            reasoning_policy="hidden",
            enabled="on",
            _save="Save",
        )
        r = self.client.post(
            path,
            {
                **body,
                "pricing_currency": "IRT",
                "input_toman": "3",
                "cached_input_toman": "0.1",
                "output_toman": "4",
            },
        )
        self.assertEqual(r.status_code, 302)
        self.model.refresh_from_db()
        self.assertEqual(self.model.input_price_per_million_rial, 30)
        self.assertEqual(self.model.cached_input_price_per_million_rial, 1)
        r = self.client.post(
            path,
            {
                **body,
                "pricing_currency": "USD",
                "input_price_per_million_usd": "2.2",
                "cached_input_price_per_million_usd": "0",
                "output_price_per_million_usd": "8",
                "markup_percent": "3",
            },
        )
        self.assertEqual(r.status_code, 302)
        self.model.refresh_from_db()
        self.assertIsNone(self.model.input_price_per_million_rial)
        self.assertEqual(self.model.input_price_per_million_usd, Decimal("2.2"))
        self.assertIsNone(self.model.cached_input_price_per_million_rial)
        self.assertEqual(self.model.cached_input_price_per_million_usd, 0)


class UpgradeTests(TransactionTestCase):
    """Run on Django's disposable test database, including a pre-upgrade live hold."""

    def test_existing_tariffs_balances_postings_and_inflight_settlement(self):
        from django.db.migrations.executor import MigrationExecutor

        before = [("portal", "0023_private_chat_images")]
        executor = MigrationExecutor(connection)
        after = executor.loader.graph.leaf_nodes()
        executor.migrate(before)
        try:
            old = executor.loader.project_state(before).apps
            user = old.get_model("auth", "User").objects.create(username="legacy")
            old.get_model("portal", "Account").objects.create(
                user=user, credit_limit_rial=500, credit_reserved_rial=200
            )
            ledger = old.get_model("portal", "CreditTransaction").objects.create(
                user=user,
                kind="grant",
                amount_rial=500,
                balance_after_rial=500,
                reference="original",
            )
            m = old.get_model("portal", "LanguageModel").objects.create(
                name="Legacy",
                model_id="legacy",
                provider="demo",
                input_price_per_million_rial=1000000,
                output_price_per_million_rial=0,
            )
            chat = old.get_model("portal", "Conversation").objects.create(
                user=user, title="legacy"
            )
            messages = old.get_model("portal", "Message").objects
            turn = messages.create(
                conversation=chat, role="user", content="q", status="running"
            )
            reply = messages.create(
                conversation=chat,
                role="assistant",
                parent=turn,
                model=m,
                status="running",
                input_price_snapshot_rial=1000000,
                output_price_snapshot_rial=0,
                reserved_credit_rial=200,
                reserved_tokens=200,
            )
        finally:
            with patch.object(fx, "download") as fetch:
                MigrationExecutor(connection).migrate(after)
                fetch.assert_not_called()
        upgraded = LanguageModel.objects.get(pk=m.pk)
        self.assertEqual(
            (
                upgraded.pricing_currency,
                upgraded.input_price_per_million_rial,
                upgraded.output_price_per_million_rial,
            ),
            ("IRT", 1000000, 0),
        )
        owner = User.objects.get(pk=user.pk)
        self.assertEqual(billing.balance(owner.account)["credit_available_rial"], 300)
        grant = CreditTransaction.objects.get(pk=ledger.pk)
        self.assertEqual(grant.amount_rial, 500)
        self.assertIsNone(grant.exchange_rate_id)
        finish_reply(reply.pk, "completed", "ok", Usage(10, 5, 15, cached=7))
        self.assertEqual(
            CreditTransaction.objects.get(reply_id=reply.pk).amount_rial, -10
        )
