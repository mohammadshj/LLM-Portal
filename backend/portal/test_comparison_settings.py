from uuid import uuid4
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from .billing import change_credit
from .models import (
    Account,
    Conversation,
    CreditTransaction,
    LanguageModel,
    SystemSettings,
)


class ComparisonSettingsTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user("chat-user")
        self.client = APIClient()
        self.client.force_login(self.user)
        self.chat = Conversation.objects.create(user=self.user, title="history")
        self.url = f"/api/conversations/{self.chat.pk}/"
        self.ids = [
            LanguageModel.objects.create(
                name=str(i),
                model_id=str(i),
                provider="demo",
                input_price_per_million_rial=1000000,
                output_price_per_million_rial=1000000,
            ).pk
            for i in range(4)
        ]
        self.user.account.allowed_models.set(self.ids)
        change_credit(self.user.pk, "grant", 100000, "fixture", "test")

    def post(self, ids=None, path="", **fields):
        data = {"content": "message", "request_id": str(uuid4()), **fields}
        if ids is not None:
            data["model_ids"] = ids
        return self.client.post(self.url + path, data, format="json")

    def test_admin_and_session_api(self):
        self.assertFalse(SystemSettings.objects.get(pk=1).enable_model_comparison)
        url = "/admin/portal/systemsettings/1/change/"
        for is_staff in (False, True):
            self.user.is_staff = is_staff
            self.user.save()
            self.assertNotEqual(
                self.client.post(url, {"enable_model_comparison": "on"}).status_code,
                200,
            )
            self.assertFalse(
                self.client.get("/api/auth/me/").data["enable_model_comparison"]
            )
        self.assertEqual(
            self.client.post(
                "/api/auth/me/", {"enable_model_comparison": True}
            ).status_code,
            405,
        )
        self.client.force_login(get_user_model().objects.create_superuser("admin"))
        self.assertContains(self.client.get(url), "فعال‌سازی قابلیت مقایسه مدل‌ها")
        for value in (True, False):
            fields = {"enable_model_comparison": "on"} if value else {}
            self.assertEqual(self.client.post(url, fields).status_code, 302)
            self.assertEqual(
                SystemSettings.objects.get(pk=1).enable_model_comparison, value
            )
            self.assertEqual(
                self.client.get("/api/auth/me/").data["enable_model_comparison"], value
            )

    def test_disabled_comparison_cannot_reserve_or_contact_provider(self):
        before = CreditTransaction.objects.count()
        with patch("portal.streaming.stream_complete") as provider:
            for path in ("", "stream/", "estimate/"):
                result = self.post(self.ids[:2], path, enable_model_comparison=True)
                self.assertEqual(result.status_code, 400)
            provider.assert_not_called()
        self.assertFalse(self.chat.messages.exists())
        self.assertEqual(CreditTransaction.objects.count(), before)
        self.assertEqual(Account.objects.get(user=self.user).credit_reserved_rial, 0)
        for model in self.ids[:2]:
            self.assertEqual(self.post([model]).status_code, 200)

    def test_historical_comparison_and_single_model_revisions(self):
        SystemSettings.objects.update_or_create(
            pk=1, defaults={"enable_model_comparison": True}
        )
        self.assertEqual(self.post(self.ids).status_code, 400)
        saved = self.post(self.ids[:3])
        self.assertEqual(saved.status_code, 200)
        leaf = saved.data["active_leaf"]
        SystemSettings.objects.filter(pk=1).update(enable_model_comparison=False)
        self.assertEqual(
            self.client.get(self.url).data["messages"], saved.data["messages"]
        )
        for path in ("", "stream/", "estimate/"):
            for ids in (None, self.ids[:2]):
                self.assertEqual(
                    self.post(ids, path, edit_of=leaf, expected_leaf=leaf).status_code,
                    400,
                )
        self.assertEqual(self.chat.messages.count(), 4)
        # Editing with the composer's single selection and regenerating a specific reply
        # are explicit one-model revisions. The original three replies stay in history.
        single = self.post([self.ids[1]], edit_of=leaf, expected_leaf=leaf)
        self.assertEqual(single.status_code, 200)
        self.assertEqual(
            [
                m["model_id"]
                for m in single.data["messages"]
                if m["role"] == "assistant"
            ],
            [self.ids[1]],
        )
        implicit = self.post(None, edit_of=single.data["active_leaf"])
        self.assertEqual(implicit.status_code, 200)
        self.assertEqual(self.chat.messages.filter(parent_id=leaf).count(), 3)
