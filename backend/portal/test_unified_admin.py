from uuid import uuid4
from django.contrib.admin.models import LogEntry
from django.contrib.auth.models import User, Group, Permission
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import (
    LanguageModel,
    SystemSettings,
    BillingPolicy,
    CreditTransaction,
    Conversation,
    Message,
    ModelConnection,
)
from .model_access import accessible_models

BASE = "/api/admin/"


class UnifiedAdminTests(TestCase):
    def setUp(self):
        self.root = User.objects.create_superuser("root")
        self.member = User.objects.create_user("member")
        self.client = APIClient()
        self.client.force_login(self.root)
        self.model = LanguageModel.objects.create(
            name="demo",
            model_id="demo",
            provider="demo",
            input_price_per_million_rial=1,
            output_price_per_million_rial=3,
        )
        self.user_path = f"users/{self.member.pk}/"

    def post(self, path, status=200, **body):
        r = self.client.post(BASE + path, {"confirm": True, **body}, format="json")
        self.assertEqual(r.status_code, status, r.content[:300])
        return r.json()

    def get(self, path):
        r = self.client.get(BASE + path)
        self.assertEqual(r.status_code, 200, r.content[:300])
        return r.json()

    def test_scopes_and_csrf(self):
        for u in (
            None,
            self.member,
            User.objects.create_user("staff", is_staff=True),
            User.objects.create_user("no-staff", is_superuser=True),
        ):
            self.client.logout()
            if u:
                self.client.force_login(u)
            for path in (
                "overview/",
                "system/",
                "transactions/1/",
                "groups/",
                "options/permissions/",
                "options/groups/",
                "options/models/",
                "logs/",
                "users/",
                self.user_path,
                "providers/?catalog=1",
                "billing/providers/",
            ):
                self.assertEqual(self.client.get(BASE + path).status_code, 403)
            for path in (
                "credit/",
                "grants/",
                "groups/",
                "system/",
                self.user_path,
                "users/",
                "providers/",
            ):
                self.assertEqual(
                    self.client.post(
                        BASE + path, {"confirm": True}, format="json"
                    ).status_code,
                    403,
                )
        csrf = APIClient(enforce_csrf_checks=True)
        csrf.force_login(self.root)
        self.assertEqual(
            csrf.post(BASE + "system/", {"confirm": True}, format="json").status_code,
            403,
        )
        self.client.force_login(self.root)
        self.post("overview/", 405)
        self.assertEqual(self.client.get(BASE + "credit/").status_code, 405)
        self.assertEqual(self.client.get(BASE + "users/0/").status_code, 404)
        self.assertIn("no-store", self.client.get(BASE + "users/")["Cache-Control"])

    def test_user_lifecycle_no_secrets_self_protection(self):
        secret = "Example-Secret-5972!"
        create = dict(
            username="new-account", role="user", is_active=True, password=secret
        )
        self.post("users/", 400, **{**create, "password": "123"})
        self.post("users/", 400, **create, confirm=False)
        uid = self.post("users/", **create, is_superuser=True, credit_limit_rial=9999)[
            "id"
        ]
        u = User.objects.get(pk=uid)
        self.assertTrue(u.check_password(secret))
        self.assertFalse(u.is_superuser)
        self.assertEqual(u.account.credit_limit_rial, 0)
        for path in ["users/", f"users/{uid}/", "logs/"]:
            response = str(self.get(path))
            self.assertNotIn(secret, response)
            self.assertNotIn(u.password, response)
        self.assertNotIn(secret, str(list(LogEntry.objects.values())))
        self.post(f"users/{uid}/", username=u.username, role="admin", is_active=True)
        self.assertTrue(User.objects.get(pk=uid).is_superuser)
        for data in [
            dict(username="root", role="admin", is_active=False),
            dict(username="root", role="user", is_active=True),
            dict(action="delete", username="root"),
        ]:
            self.post(f"users/{self.root.pk}/", 400, **data)
        self.post(f"users/{uid}/", action="delete", username=u.username)
        self.assertFalse(User.objects.filter(pk=uid).exists())

    def test_group_and_personal_access_combine_and_revoke(self):
        perm = Permission.objects.first()
        body = dict(name="editors", models=[self.model.pk], permissions=[perm.pk])
        gid = self.post("groups/", **body)["id"]
        self.post(
            self.user_path,
            username="member",
            role="staff",
            is_active=True,
            groups=[gid],
        )
        row = self.get(self.user_path)
        self.assertIn(perm.pk, row["effective"])
        self.assertEqual(row["group_models"], [self.model.pk])
        self.assertEqual(self.get("groups/")["results"][0]["members"], 1)
        self.assertEqual(self.get("users/?group=" + str(gid))["count"], 1)
        self.assertEqual(self.get("users/?model=" + str(self.model.pk))["count"], 2)
        self.assertEqual(accessible_models(self.member).count(), 1)
        self.post(
            "grants/", users=[self.member.pk], operation="add", models=[self.model.pk]
        )
        self.assertEqual(accessible_models(self.member).count(), 1)
        self.post(f"groups/{gid}/", action="delete", name="editors")
        self.assertFalse(Group.objects.exists())
        self.assertEqual(accessible_models(self.member).count(), 1)
        self.post("grants/", users=[self.member.pk], operation="set", models=[])
        self.assertFalse(accessible_models(self.member).exists())
        self.post(
            self.user_path,
            400,
            username="not-saved",
            role="admin",
            is_active=True,
            groups=[gid],
        )
        self.member.refresh_from_db()
        self.assertEqual(self.member.username, "member")
        self.assertFalse(self.member.is_superuser)

    def test_locked_credit_and_replay(self):
        args = dict(
            operation="grant",
            users=[self.member.pk],
            amount="24.3",
            reason="test",
            reference=str(uuid4()),
        )
        self.post("credit/", **args)
        self.post("credit/", **args)
        self.assertEqual(CreditTransaction.objects.count(), 1)
        self.assertEqual(self.member.account.credit_limit_rial, 243)
        self.post("credit/", 400, **{**args, "amount": "26"})
        self.post(
            "credit/",
            400,
            **{
                **args,
                "operation": "decrease",
                "users": [self.member.pk, User.objects.create_user("poor").pk],
                "reference": str(uuid4()),
            },
        )
        self.assertEqual(self.get(self.user_path)["credit_available_rial"], 243)
        self.post(self.user_path, 400, action="delete", username="member")
        row = CreditTransaction.objects.get()
        self.assertEqual(self.get(f"transactions/{row.pk}/")["amount_rial"], 243)
        self.assertEqual(self.get("logs/?target=credittransaction")["count"], 1)
        self.post(
            "credit/",
            400,
            **{
                **args,
                "operation": "refund",
                "refund_of": row.pk,
                "reference": str(uuid4()),
            },
        )

    def test_system_and_dashboard(self):
        self.post("system/", comparison=True, default_credit="1.1")
        self.assertTrue(SystemSettings.comparison_enabled())
        self.assertEqual(BillingPolicy.objects.get().default_credit_rial, 11)
        self.assertEqual(self.get(self.user_path)["credit_limit_rial"], 0)
        self.assertEqual(
            User.objects.create_user("other").account.credit_limit_rial, 11
        )
        self.assertEqual(self.get("overview/")["users"]["total"], 3)
        self.assertEqual(self.get("logs/?target=billingpolicy")["count"], 1)
        self.post("system/", 400, comparison=False, default_credit="0.01")
        self.assertTrue(SystemSettings.comparison_enabled())
        self.assertEqual(self.get("users/?q=mem&size=1")["count"], 1)
        self.assertEqual(self.get("options/models/")["count"], 1)
        self.assertTrue(self.get("options/permissions/")["results"])

    def test_demo_central_catalog_and_money(self):
        self.assertEqual(
            self.get("providers/?catalog=1&size=1")["results"][0]["id"], self.model.pk
        )
        path = f"providers/?model={self.model.pk}"
        self.assertFalse(self.get(path)["check_available"])
        data = dict(
            model_id="demo",
            name="renamed",
            enabled=True,
            input_toman="5.1",
            output_toman="4.3",
        )
        body = dict(action="model", model_pk=self.model.pk, model=data)
        self.post("providers/", **body)
        self.model.refresh_from_db()
        self.assertEqual(self.model.input_price_per_million_rial, 51)
        self.assertEqual(self.get(path)["output_price_per_million_rial"], 43)
        self.post(
            "providers/",
            action="publish_catalog",
            enabled=False,
            models=[self.model.pk],
        )
        self.assertFalse(self.get(path)["enabled"])
        self.post(
            "providers/",
            400,
            **{**body, "model": {**data, "input_price_per_million_rial": 30}},
        )

    def test_cancel_on_disable_and_safe_delete(self):
        chat = Conversation.objects.create(user=self.member, title="private")
        turn = Message.objects.create(
            conversation=chat, role="user", status="running", content="hidden"
        )
        self.post(
            self.user_path, username=self.member.username, role="user", is_active=False
        )
        turn.refresh_from_db()
        self.assertTrue(turn.cancel_requested)
        self.post(self.user_path, 400, action="delete", username=self.member.username)
        self.assertNotIn("hidden", str(self.get("logs/")))

    def test_delete_unused_provider_only(self):
        conn = ModelConnection.objects.create(
            name="Example", base_url="https://example.com/v1"
        )
        data = next(
            c for c in self.get("providers/")["connections"] if c["id"] == conn.pk
        )
        body = dict(
            id=conn.pk, version=data["version"], action="delete", name=conn.name
        )
        self.post("providers/", 400, **body, confirm=False)
        self.post("providers/", **body)
        self.assertFalse(ModelConnection.objects.filter(pk=conn.pk).exists())

    def test_usage_cache_and_refund_remain_after_chat_deletion(self):
        from .billing import change_credit
        from .services import reserve_turn, finish_reply
        from .tokens import Usage

        change_credit(self.member.pk, "grant", 1000, "test", "reason")
        self.member.account.allowed_models.add(self.model)
        chat = Conversation.objects.create(user=self.member, title="temporary")
        turn, jobs = reserve_turn(self.member, chat, "hello", [self.model.pk])
        finish_reply(jobs[0].reply.pk, "completed", "answer", Usage(3, 5, 8, 2, 2))
        chat.delete()
        usage = CreditTransaction.objects.get(kind="usage")
        totals = self.get("billing/providers/")["totals"]
        self.assertEqual(totals["cached"], 2)
        self.assertEqual(totals["tokens"], 8)
        self.assertEqual(totals["reasoning"], 2)
        data = dict(
            operation="refund",
            users=[self.member.pk],
            amount="0.1",
            reason="test",
            refund_of=usage.pk,
        )
        self.post("credit/", reference=str(uuid4()), **data)
        self.post("credit/", 400, reference=str(uuid4()), **data)
        self.model.enabled = False
        self.model.save()
        self.post(
            "providers/",
            409,
            action="delete_model",
            model_pk=self.model.pk,
            model_id="demo",
        )
        self.assertFalse(LogEntry.objects.filter(action_flag=3).exists())

    def test_model_options_and_protected_delete(self):
        body = dict(action="delete_model", model_pk=self.model.pk, model_id="demo")
        self.post("providers/", 400, **body)
        data = dict(
            model_id="demo",
            name="demo",
            enabled=False,
            output_parameter="max_completion_tokens",
            stream_usage_option=False,
            framing_tokens=64,
            adaptive_min_output=128,
            tokenizer_name="local",
        )
        self.post("providers/", action="model", model_pk=self.model.pk, model=data)
        details = self.get(f"providers/?model={self.model.pk}")
        for key in (
            "output_parameter",
            "stream_usage_option",
            "framing_tokens",
            "adaptive_min_output",
            "tokenizer_name",
        ):
            self.assertEqual(details[key], data[key])
        self.post("providers/", 400, **body, confirm=False)
        self.post("providers/", 400, **{**body, "model_id": "other"})
        self.post("providers/", **body)
        self.assertFalse(LanguageModel.objects.exists())

    @override_settings(SESSION_SAVE_EVERY_REQUEST=False)
    def test_query_count_is_bounded(self):
        for i in range(10):
            User.objects.create_user(f"more{i}")
            Group.objects.create(name=f"group{i}")
            LanguageModel.objects.create(
                provider="demo", name=f"model{i}", model_id=f"demo{i}"
            )
        for path in ("users/", "groups/", "providers/?catalog=1"):
            with self.subTest(path=path), self.assertNumQueries(4):
                self.get(path)
