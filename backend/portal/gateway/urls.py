from django.urls import path

from . import public

urlpatterns = [
    path(endpoint, public.gateway, {"endpoint": endpoint})
    for endpoint in ("models", "balance", "key/info", "usage", "chat/completions")
] + [
    path("", public.unknown),
    path("models/<str:model_id>", public.gateway, {"endpoint": "model"}),
    path("<path:unmatched>", public.unknown),
]
