import asyncio
import json
from contextlib import aclosing

from asgiref.sync import sync_to_async
from django.http import JsonResponse
from django.utils import timezone

from .. import providers
from ..streaming import EventStreamResponse
from ..tokens import Usage
from .accounting import finish
from .errors import Failure


def reported(usage: Usage | None) -> dict | None:
    if not usage:
        return None
    data = {
        "prompt_tokens": usage.incoming,
        "completion_tokens": usage.outgoing,
        "total_tokens": usage.total,
    }
    if usage.cached is not None:
        data["prompt_tokens_details"] = {"cached_tokens": usage.cached}
    if usage.reasoning is not None:
        data["completion_tokens_details"] = {"reasoning_tokens": usage.reasoning}
    return data


def frame(body):
    return b"data: " + json.dumps(body, ensure_ascii=False).encode() + b"\n\n"


class Completion:
    def __init__(self, row, plan, timeout):
        self.row, self.plan, self.timeout = row, plan, timeout
        self.started = False
        self.parts = []
        self.output_bytes = 0
        self.first_ms = None
        self.usage = None
        self.reasoning = 0
        self.reason = None
        self.base = {
            "id": "chatcmpl-" + row.pk.hex,
            "created": int(row.started_at.timestamp()),
            "model": row.public_model,
        }

    def close_unstarted(self):
        if not self.started:
            finish(self.row, "cancelled", 499, "client_disconnected")

    def chunk(self, delta, reason=None):
        data = dict(
            self.base,
            object="chat.completion.chunk",
            choices=[dict(index=0, delta=delta, finish_reason=reason)],
        )
        if self.plan.include_usage:
            data["usage"] = None
        return frame(data)

    async def generate(self):
        self.started = True
        status, http, code = "cancelled", 499, "client_disconnected"
        plan = self.plan
        try:
            stream = providers.stream_complete(
                plan.model, plan.messages, generation=plan.generation
            )
            async with asyncio.timeout(self.timeout), aclosing(stream):
                async for event in stream:
                    if event.kind == "delta":
                        if self.first_ms is None:
                            self.first_ms = round(
                                (timezone.now() - self.row.started_at).total_seconds()
                                * 1000
                            )
                        self.output_bytes += len(event.text.encode())
                        if plan.stream:
                            yield self.chunk({"content": event.text})
                        else:
                            self.parts.append(event.text)
                    elif event.kind == "reasoning_delta":
                        self.reasoning += len(event.text.encode())
                    elif event.kind == "usage":
                        self.usage = Usage(
                            event.input_tokens,
                            event.output_tokens,
                            event.total_tokens,
                            event.reasoning_tokens,
                            event.cached_input_tokens,
                        )
                    elif event.kind == "done":
                        self.reason = event.finish_reason
            if self.reason not in ("stop", "length"):
                raise providers.ProviderError("Missing or unsupported finish reason")
            status, http, code = "completed", 200, ""
        except (providers.ProviderError, TimeoutError) as exc:
            self.usage = getattr(exc, "usage", None) or self.usage
            timed_out = isinstance(exc, TimeoutError) or getattr(exc, "code", "") in (
                "timeout",
                "http_504",
                "http_408",
            )
            status, http, code = (
                ("failed", 504, "provider_timeout")
                if timed_out
                else ("failed", 502, "provider_error")
            )
            raise Failure(http, code) from None
        except Exception:
            status, http, code = "failed", 500, "internal_error"
            raise Failure(http, code) from None
        finally:
            await asyncio.shield(
                sync_to_async(finish)(
                    self.row,
                    status,
                    http,
                    code,
                    output_bytes=self.output_bytes,
                    reasoning_bytes=self.reasoning,
                    usage=self.usage,
                    first_ms=self.first_ms,
                )
            )

    async def frames(self):
        try:
            yield self.chunk({"role": "assistant", "content": ""})
            async with aclosing(self.generate()) as events:
                async for packet in events:
                    yield packet
            yield self.chunk({}, self.reason)
            if self.plan.include_usage:
                yield frame(
                    dict(
                        self.base,
                        object="chat.completion.chunk",
                        choices=[],
                        usage=reported(self.usage),
                    )
                )
        except Failure as exc:
            yield frame(exc.body)
        except Exception:
            yield frame(Failure(500, "internal_error").body)
        finally:
            if not self.started:
                await sync_to_async(self.close_unstarted)()
        yield b"data: [DONE]\n\n"

    async def response(self):
        if self.plan.stream:
            return EventStreamResponse(self)
        async for _ in self.generate():
            pass
        message = {"role": "assistant", "content": "".join(self.parts)}
        return JsonResponse(
            dict(
                self.base,
                object="chat.completion",
                choices=[dict(index=0, message=message, finish_reason=self.reason)],
                usage=reported(self.usage),
            )
        )
