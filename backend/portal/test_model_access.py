from unittest.mock import patch

from django.contrib.auth.models import User
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase
from django.urls import reverse
from rest_framework.test import APIClient

from .billing import change_credit
from .models import (
    Account,
    Conversation,
    CreditTransaction,
    LanguageModel,
    Message,
    SystemSettings,
)


def model(name, **fields):
    return LanguageModel.objects.create(
        name=name,
        model_id=name,
        provider="demo",
        input_price_per_million_rial=1000000,
        output_price_per_million_rial=1000000,
        **fields,
    )


class ModelAccessTests(TestCase):
    def setUp(self):
        self.first = model("first", default_for_new_accounts=True)
        self.second = model("second")
        self.member = User.objects.create_user("member")
        self.root = User.objects.create_superuser("operator")
        self.api = APIClient()
        self.api.force_login(self.member)
        self.chat = Conversation.objects.create(user=self.member, title="history")
        self.url = f"/api/conversations/{self.chat.pk}/"
        self.client.force_login(self.root)

    def catalog(self):
        result = self.api.get("/api/models/?catalog=1")
        self.assertIn("no-store", result["Cache-Control"])
        return [row["id"] for row in result.json()]

    def test_defaults_are_snapshots_and_only_superuser_has_implicit_grants(self):
        self.assertEqual(self.catalog(), [self.first.pk])
        third = model("third", default_for_new_accounts=True)
        self.first.default_for_new_accounts = False
        self.first.save()
        later = User.objects.create_user("staff", is_staff=True)
        self.assertEqual(self.catalog(), [self.first.pk])
        self.api.force_login(later)
        self.assertEqual(self.catalog(), [third.pk])
        later.account.allowed_models.clear()
        self.assertEqual(self.catalog(), [])
        self.api.force_login(self.root)
        self.assertEqual(self.catalog(), [self.first.pk, self.second.pk, third.pk])
        third.enabled = False
        third.save()
        self.assertNotIn(third.pk, self.catalog())
        chat = Conversation.objects.create(user=self.root, title="root")
        result = self.api.post(
            f"/api/conversations/{chat.pk}/",
            {"model_ids": [third.pk], "content": "q"},
            format="json",
        )
        self.assertEqual(result.status_code, 403)

    def test_admission_history_revisions_comparison_and_independent_billing(self):
        payload = {"model_ids": [self.first.pk], "content": "question"}
        self.assertEqual(
            self.api.post(self.url, payload, format="json").status_code, 400
        )
        change_credit(self.member.pk, "grant", 10000, "test", "test")
        accepted = self.api.post(self.url, payload, format="json")
        self.assertEqual(accepted.status_code, 200)
        previous = accepted.json()
        self.member.account.allowed_models.set([self.second])
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        account_before = Account.objects.values().get(user=self.member)
        ledger_before = list(CreditTransaction.objects.values().order_by("pk"))
        leaf = previous["active_leaf"]
        with patch("portal.streaming.stream_complete") as provider:
            for path in (
                self.url,
                self.url + "stream/",
                self.url + "estimate/",
                "/api/credits/estimate/",
            ):
                bodies = [
                    payload,
                    {**payload, "model_ids": [self.second.pk, self.first.pk]},
                ]
                if path != "/api/credits/estimate/":
                    bodies += [
                        {"edit_of": leaf, "content": "inherited"},
                        {**payload, "edit_of": leaf},
                    ]
                for body in bodies:
                    with self.subTest(path=path, body=body):
                        response = self.api.post(path, body, format="json")
                        self.assertEqual(response.status_code, 403)
                        self.assertEqual(response.json()["code"], "model_access_denied")
            self.member.account.allowed_models.clear()
            self.assertEqual(self.catalog(), [])
            self.assertEqual(
                self.api.post(self.url, payload, format="json").status_code, 403
            )
            self.member.account.allowed_models.add(self.first)
            LanguageModel.objects.filter(pk=self.first.pk).update(enabled=False)
            self.assertEqual(
                self.api.post(self.url, payload, format="json").status_code, 403
            )
            provider.assert_not_called()
        self.assertEqual(Account.objects.values().get(user=self.member), account_before)
        self.assertEqual(
            list(CreditTransaction.objects.values().order_by("pk")), ledger_before
        )
        self.assertEqual(self.api.get(self.url).json(), previous)
        reply = previous["messages"][-1]
        for value in ("up", "down", ""):
            response = self.api.put(
                f"{self.url}messages/{reply['id']}/feedback/",
                {"feedback": value},
                format="json",
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(Message.objects.get(pk=reply["id"]).feedback, value)

    def test_admin_changes_creation_defaults_without_rewriting_existing_grants(self):
        url = reverse("admin:portal_languagemodel_changelist")
        formset = self.client.get(url).context["cl"].formset
        data = {f"form-{k}": v for k, v in formset.management_form.initial.items()}
        for form in formset:
            data[f"{form.prefix}-id"] = form.instance.pk
            if form.instance.pk == self.second.pk:
                data[f"{form.prefix}-default_for_new_accounts"] = "on"
        response = self.client.post(url, {**data, "_save": "1"})
        self.assertEqual(response.status_code, 302)
        created = User.objects.create_user("next")
        self.assertEqual(list(created.account.allowed_models.all()), [self.second])
        self.assertEqual(self.catalog(), [self.first.pk])

    def test_admin_add_edit_filter_and_bulk_permissions(self):
        add_url = reverse("admin:auth_user_add")
        initial = self.client.get(add_url).context["adminform"].form
        self.assertEqual(list(initial.initial["allowed_models"]), [self.first.pk])
        data = {
            "username": "created",
            "role": "user",
            "is_active": "on",
            "usable_password": "true",
            "password1": "Pass-test-59742!",
            "password2": "Pass-test-59742!",
            "allowed_models": [self.second.pk],
        }
        self.assertEqual(self.client.post(add_url, data).status_code, 302)
        created = User.objects.get(username="created")
        self.assertEqual(list(created.account.allowed_models.all()), [self.second])
        edit = reverse("admin:auth_user_change", args=[self.member.pk])
        self.assertEqual(
            self.client.post(
                edit,
                {"username": self.member.username, "role": "user", "is_active": "on"},
            ).status_code,
            302,
        )
        self.assertEqual(self.catalog(), [])
        listing = reverse("admin:auth_user_changelist")
        filtered = self.client.get(listing, {"accessible_model": self.second.pk})
        self.assertCountEqual(filtered.context["cl"].queryset, [created, self.root])
        bulk = {
            "action": "manage_model_access",
            "_selected_action": [self.member.pk, created.pk],
        }
        preview = self.client.post(listing, bulk)
        self.assertContains(preview, "confirm_access")
        for operation, ids, expected in [
            ("add", [self.first.pk], [self.first.pk]),
            ("set", [self.first.pk, self.second.pk], [self.first.pk, self.second.pk]),
            ("remove", [self.first.pk], [self.second.pk]),
            ("set", [], []),
        ]:
            response = self.client.post(
                listing,
                {
                    **bulk,
                    "operation": operation,
                    "allowed_models": ids,
                    "confirm_access": "1",
                },
            )
            self.assertEqual(response.status_code, 302)
            self.assertEqual(self.catalog(), expected)
        self.assertFalse(created.account.allowed_models.exists())


class AccessMigrationTests(TransactionTestCase):
    def test_upgrade_grants_active_catalog_and_preserves_existing_rows(self):
        user = User.objects.create_user("existing")
        first, second = model("A"), model("B")
        model("disabled", enabled=False)
        chat = Conversation.objects.create(user=user, title="retained")
        answer = Message.objects.create(
            conversation=chat, model=first, role="assistant", content="old answer"
        )
        change_credit(user.pk, "grant", 12345, "existing", "retained")
        account = Account.objects.values().get(user=user)
        posting = CreditTransaction.objects.values().get(user=user)
        executor = MigrationExecutor(connection)
        executor.migrate([("portal", "0019_system_settings")])
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        self.assertCountEqual(user.account.allowed_models.all(), [first, second])
        self.assertEqual(Account.objects.values().get(user=user), account)
        self.assertEqual(CreditTransaction.objects.values().get(user=user), posting)
        self.assertEqual(Message.objects.get(pk=answer.pk).content, "old answer")
        self.assertEqual(Conversation.objects.get(pk=chat.pk).title, "retained")
        self.assertFalse(
            User.objects.create_user("after").account.allowed_models.exists()
        )
