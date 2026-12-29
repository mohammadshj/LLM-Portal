from django.urls import path

from . import image_views, views
from .gateway import panel
from .exchange_admin import ExchangeAdmin
from .provider_admin import ProviderAdmin
from . import billing_reports, access_admin, operations_admin

urlpatterns = [
    path("api-keys/", panel.mine),
    path("api-keys/<int:pk>/", panel.mine),
    path("api-keys/<int:pk>/reveal/", panel.handoff),
    path("admin/api-keys/", panel.Keys.as_view()),
    path("admin/api-keys/<int:pk>/", panel.Keys.as_view()),
    path("admin/api-keys/users/<int:pk>/models/", panel.Choices.as_view()),
    path("admin/api-keys/report/", panel.dashboard),
    path("admin/api-keys/settings/", panel.Configuration.as_view()),
    path("images/", image_views.ImageUpload.as_view()),
    path("images/<uuid:pk>/", image_views.ImageAccess.as_view()),
    path("admin/exchange-rate/", ExchangeAdmin.as_view()),
    path("admin/overview/", operations_admin.Overview.as_view()),
    path("admin/system/", operations_admin.System.as_view()),
    path("admin/logs/", operations_admin.Activity.as_view()),
    path("admin/transactions/<int:pk>/", operations_admin.Posting.as_view()),
    path("admin/users/", access_admin.Users.as_view()),
    path("admin/users/<int:pk>/", access_admin.Users.as_view()),
    path("admin/groups/", access_admin.Groups.as_view()),
    path("admin/groups/<int:pk>/", access_admin.Groups.as_view()),
    *[
        path(f"admin/options/{kind}/", access_admin.Options.as_view(), {"kind": kind})
        for kind in ("groups", "permissions", "models")
    ],
    *[
        path(f"admin/{kind}/", access_admin.BatchAction.as_view(), {"kind": kind})
        for kind in ("credit", "grants")
    ],
    path("admin/providers/", ProviderAdmin.as_view()),
    path("auth/csrf/", views.csrf),
    path("auth/login/", views.sign_in),
    path("auth/logout/", views.sign_out),
    path("auth/me/", views.me),
    path("health/", views.health),
    path("models/", views.Models.as_view()),
    path("credits/<str:view>/report/", billing_reports.personal_report),
    path("admin/billing/<str:view>/", billing_reports.admin_report),
    path("credits/estimate/", views.estimate),
    path("conversations/<int:pk>/estimate/", views.estimate),
    path("conversations/", views.Conversations.as_view()),
    path("conversations/<int:pk>/", views.conversation_detail),
    path("conversations/<int:pk>/stream/", views.ConversationStream.as_view()),
    path(
        "conversations/<int:pk>/requests/<uuid:request_id>/cancel/",
        views.cancel_generation,
    ),
    path(
        "conversations/<int:pk>/messages/<int:message_id>/versions/",
        views.message_versions,
    ),
    path(
        "conversations/<int:pk>/messages/<int:message_id>/feedback/",
        views.response_feedback,
    ),
    path(
        "conversations/<int:pk>/requests/<uuid:request_id>/models/<int:model_id>/cancel/",
        views.cancel_model,
    ),
    path("usage/", views.usage),
]
