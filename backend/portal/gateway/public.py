"""Session-independent, bearer-only public ASGI endpoints."""

import asyncio

from asgiref.sync import sync_to_async
from django.core.exceptions import RequestDataTooBig
from django.db import DatabaseError
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from rest_framework.exceptions import ValidationError

from ..models import GatewaySettings
from . import accounting, routing, reports
from .auth import authenticate
from .completion import Completion
from .errors import Failure


def info(key):
    now = timezone.now()
    return dict(
        name=key.name,
        masked=key.masked,
        status=key.state(now),
        created_at=key.created_at,
        starts_at=key.starts_at,
        expires_at=key.expires_at,
        seconds_remaining=max(0, int((key.expires_at - now).total_seconds())),
        rpm=key.rpm,
        tpm=key.tpm,
        concurrency=key.concurrency,
        limit_rial=key.limit_rial,
    )


def model_info(model):
    return {"id": model.public_id, "object": "model", "owned_by": "portal"}


def read(row, params, model_id):
    key = row.key
    if row.endpoint == "balance":
        return accounting.available(key, key.user.account)
    if row.endpoint == "usage":
        return reports.usage(
            reports.period(key.requests.filter(endpoint=reports.CHAT), params)
        )
    if row.endpoint == "key/info":
        return dict(
            info(key), models=[m.public_id for m in routing.eligible(key.user, key)]
        )
    if model_id is not None:
        return model_info(routing.resolve(key, model_id))
    return {
        "object": "list",
        "data": [model_info(m) for m in routing.eligible(key.user, key)],
    }


def begin(request, endpoint):
    config = GatewaySettings.current()
    if not config.enabled:
        raise Failure(503, "service_unavailable")
    identity = authenticate(request.META)
    if request.method != ("POST" if endpoint == reports.CHAT else "GET"):
        raise Failure(405, "method_not_allowed")
    if set(request.GET) - ({"from", "to"} if endpoint == "usage" else set()):
        raise Failure(400, "unsupported_parameter")
    return config, accounting.start(identity, request.META, endpoint, config.timeout)


@csrf_exempt
@never_cache
async def gateway(request, endpoint, model_id=None):
    row = None
    try:
        config, row = await sync_to_async(begin)(request, endpoint)
        if endpoint == reports.CHAT:
            plan = await sync_to_async(routing.plan)(request, row.key, config)
            row = await sync_to_async(accounting.reserve)(row, request.META, plan)
            response = await Completion(row, plan, config.timeout).response()
        else:
            body = await sync_to_async(read)(row, request.GET, model_id)
            response = JsonResponse(body)
            await sync_to_async(accounting.finish)(row)
        response["X-Request-ID"] = str(row.pk)
        return response
    except asyncio.CancelledError:
        if row:
            await asyncio.shield(
                sync_to_async(accounting.finish)(
                    row, "cancelled", 499, "client_disconnected"
                )
            )
        raise
    except Failure as exc:
        error = exc
    except ValidationError:
        error = Failure(400, "invalid_request_error")
    except RequestDataTooBig:
        error = Failure(413, "payload_too_large")
    except DatabaseError:
        error = Failure(503, "service_unavailable")
    except Exception:
        error = Failure(500, "internal_error")
    response = error.response()
    if row:
        response["X-Request-ID"] = str(row.pk)
        try:
            await sync_to_async(accounting.finish)(
                row, "failed", error.status, error.code
            )
        except DatabaseError:
            pass  # The lease remains recoverable by cleanup.
    return response


@csrf_exempt
@never_cache
def unknown(request, unmatched=""):
    return Failure(404, "not_found").response()
