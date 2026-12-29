"""Reserve, call and settle are separate operations. No provider I/O inside atomic()."""

import hashlib
import logging
import uuid
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings as portal_settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as ConfigurationError
from django.db import transaction
from . import billing, images, pricing, exchange_rate
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from .branches import BranchState, RequestConflict, UNSPECIFIED
from .model_access import require_models
from .models import (
    Account,
    Conversation,
    LanguageModel,
    Message,
    ModelUsage,
    SystemSettings,
)
from .capabilities import runtime_model, validate_reasoning_overrides
from .thinking import validate_capabilities
from .reasoning_profiles import legacy_selection
from .tokens import Usage, input_counter

log = logging.getLogger(__name__)
LEASE = timedelta(seconds=120)
TURN_DEADLINE = timedelta(minutes=10)
EXPIRED = "مهلت درخواست به پایان رسید. دوباره تلاش کنید."


@dataclass
class Job:
    reply: Message
    model: LanguageModel
    messages: list


_locked_account = billing.locked_account


def _turn_status(turn):
    statuses = set(turn.replies.values_list("status", flat=True))
    if "running" in statuses:
        return "running"
    if statuses == {"completed"}:
        return "completed"
    if "completed" in statuses:
        return "partial"
    return (
        "cancelled" if turn.cancel_requested or statuses == {"cancelled"} else "failed"
    )


def _close_turn_if_done(turn):
    status = _turn_status(turn)
    if status != "running":
        turn.status = status
        turn.lease_until = None
        turn.save(update_fields=["status", "lease_until"])


def _expire_locked(user_id, now):
    # Caller owns Account lock. Recheck expiry under the turn lock because an
    # owner may renew its lease between the scheduler scan and this transaction.
    stale = list(
        Message.objects.select_for_update()
        .filter(
            conversation__user_id=user_id,
            role="user",
            status="running",
            lease_until__lte=now,
        )
        .order_by("id")
        .select_for_update(of=("self",))
    )
    for turn in stale:
        for reply_id in turn.replies.filter(status="running").values_list(
            "pk", flat=True
        ):
            finish_reply(
                reply_id,
                "cancelled" if turn.cancel_requested else "failed",
                error=EXPIRED,
            )
        _close_turn_if_done(turn)
        log.warning("llm_reservation_expired turn_id=%s", turn.pk)
    return len(stale)


def recover_reservations():
    users = (
        Message.objects.filter(
            role="user", status="running", lease_until__lte=timezone.now()
        )
        .order_by()
        .values_list("conversation__user_id", flat=True)
        .distinct()
    )
    count = 0
    for user_id in list(users):
        with transaction.atomic():
            if Account.objects.select_for_update().filter(user_id=user_id).first():
                count += _expire_locked(user_id, timezone.now())
    from .gateway.accounting import recover

    return count + recover()


def should_cancel(turn_id):
    now = timezone.now()
    # The watcher calls this while waiting for upstream, even when no deltas arrive.
    active = Message.objects.filter(
        pk=turn_id,
        status="running",
        cancel_requested=False,
        conversation__user__is_active=True,
        lease_until__gt=now,
        created_at__gt=now - TURN_DEADLINE,
    )
    if active.filter(lease_until__lt=now + LEASE / 2).update(lease_until=now + LEASE):
        return False
    return not active.exists()


def request_cancel(user, conversation, request_id):
    # Cross-worker signal, scoped to an individual request UUID so delayed stops
    # cannot cancel a subsequent send. Settlement remains the owner's job.
    return bool(
        Message.objects.filter(
            conversation_id=conversation.pk,
            conversation__user=user,
            role="user",
            request_id=request_id,
            status="running",
        ).update(cancel_requested=True)
    )


@transaction.atomic
def request_model_cancel(user, conversation, request_id, model_id):
    # Serialize the decision with settlement, including a last delta racing a Stop.
    _locked_account(user.pk)
    turn = (
        Message.objects.select_for_update()
        .filter(
            conversation=conversation,
            conversation__user=user,
            request_id=request_id,
            role="user",
            status="running",
        )
        .first()
    )
    return bool(
        turn
        and turn.replies.filter(model_id=model_id, status="running").update(
            cancel_requested=True
        )
    )


def delete_conversation(user, conversation):
    with transaction.atomic():
        _locked_account(user.pk)
        chat = (
            Conversation.objects.select_for_update()
            .filter(pk=conversation.pk, user=user)
            .first()
        )
        if chat is None:
            return
        _expire_locked(user.pk, timezone.now())
        if chat.messages.filter(role="user", status="running").exists():
            raise RequestConflict("پیش از حذف گفتگو، درخواست فعال را متوقف کنید.")
        chat.delete()


def _origin(model):
    # Bind preserved reasoning to the exact configured service and upstream model.
    if model.reasoning_policy != "preserve":
        return ""
    target = (model.connection_id, model.connection.base_url, model.model_id)
    return hashlib.sha256(repr(target).encode()).hexdigest()


def _admission_plan(
    chat, models, content, thinking, reasoning, history_ids, attachments
):
    history = images.history_images(chat, history_ids)
    prices = pricing.PriceBook()
    plans = []
    for configured in models:
        try:
            validate_capabilities(configured)
            validate_reasoning_overrides(configured)
            model = runtime_model(configured)
            if not model.can_chat:
                raise ValidationError("این مدل از تولید متن پشتیبانی نمی‌کند.")
            if (
                model.reasoning_profile.wire == "kimi_preserved"
                and model.reasoning_policy != "preserve"
            ):
                raise ConfigurationError("سیاست تاریخچهٔ Kimi معتبر نیست.")
        except ConfigurationError:
            raise ValidationError(
                "تنظیمات Thinking یا سقف خروجی مدل معتبر نیست."
            ) from None
        tariff = prices.apply(model)
        if tariff.status == "rate_unavailable":
            raise ValidationError(exchange_rate.UNAVAILABLE)
        if tariff.status != "ok":
            raise ValidationError("تعرفهٔ معتبر ورودی و خروجی برای مدل تعیین کنید.")
        key = str(model.pk)
        level = thinking.get(key, model.thinking_default)
        profile = model.reasoning_profile
        try:
            if key in reasoning:
                settings = reasoning[key]
                level = ""
            elif key in thinking or (
                level and not model.auto_thinking and not model.reasoning_overrides
            ):
                settings = legacy_selection(model, level)
            else:
                settings = profile.defaults()
            profile.payload(settings)
        except ConfigurationError as exc:
            raise ValidationError(exc.messages) from None
        if model.reasoning_policy == "preserve" and model.connection is None:
            raise ValidationError("تنظیمات اتصال مدل کامل نیست.")
        origin = _origin(model)
        count = input_counter(model.tokenizer_name)
        messages = []
        image_bytes = image_count = 0

        def user_message(text, files):
            nonlocal image_bytes, image_count
            if files:
                images.require_vision(model)
                image_bytes += sum(file.size for file in files)
                image_count += len(files)
                if (
                    image_count > images.MAX_CONTEXT_IMAGES
                    or image_bytes > portal_settings.VISION_CONTEXT_BYTES
                ):
                    raise ValidationError(
                        "حجم یا تعداد تصاویر تاریخچه بیش از حد مجاز است. گفتگوی تازه بسازید."
                    )
                messages.append({"role": "user", "content": text, "images": files})
            else:
                messages.append({"role": "user", "content": text})
            return count(text) + len(files) * portal_settings.VISION_IMAGE_TOKENS

        bound = model.framing_tokens
        minimum_output = max(
            1, model.adaptive_min_output or 1, settings.get("budget", 0) + 1
        )
        available = min(
            model.context_window - minimum_output,
            model.catalog_facts.get("max_input_tokens", model.context_window),
        )
        prior = Message.objects.filter(
            conversation=chat,
            role="assistant",
            status="completed",
            model=model,
            parent_id__in=history_ids,
        ).order_by("id")
        fields = ["parent_id", "parent__content", "content"]
        if origin:
            fields += ["reasoning_origin", "reasoning_content"]
        for parent_id, question, answer, *preserved in prior.values_list(
            *fields
        ).iterator(chunk_size=16):
            assistant = {"role": "assistant", "content": answer}
            if origin:
                if preserved[0] != origin:
                    raise ValidationError(
                        "برای حفظ تاریخچهٔ کامل استدلال این مدل، گفتگوی تازه بسازید."
                    )
                if preserved[1] is not None:
                    assistant["reasoning_content"] = preserved[1]
            bound += user_message(question, history.get(parent_id, []))
            messages.append(assistant)
            bound += (
                2 * model.framing_tokens
                + count(answer)
                + count(assistant.get("reasoning_content", ""))
            )
            if bound > available:
                raise ValidationError(
                    "ظرفیت تاریخچهٔ مدل تکمیل شده است؛ گفتگوی تازه بسازید."
                )
        bound += user_message(content, attachments) + model.framing_tokens
        model.max_output_tokens = min(
            model.max_output_tokens, model.context_window - bound
        )
        if bound > available or model.max_output_tokens < minimum_output:
            raise ValidationError(
                "فضای کافی برای ورودی و حداقل خروجی مدل باقی نمانده است. پیام را کوتاه کنید یا گفتگوی تازه بسازید."
            )
        plans.append((model, messages, bound, level, origin, settings))
    return plans


def priced_outputs(plans, available, estimate):
    """Scale only verified caps. All models receive the same fraction of their extra output."""
    budgets = {}
    for model, _, bound, _, _, settings in plans:
        maximum = model.max_output_tokens
        # An explicit reasoning budget must still leave room for a final answer.
        minimum = max(
            model.adaptive_min_output or maximum, settings.get("budget", 0) + 1
        )
        if not model.output_price_per_million_rial:
            minimum = maximum
        budgets[model.pk] = (
            bound,
            min(minimum, maximum),
            maximum,
            model.tariff.reservation_input,
            model.output_price_per_million_rial,
        )

    scale = max(1, max(hi - lo for _, lo, hi, _, _ in budgets.values()))

    def quote(step):
        limits, holds = {}, {}
        for pk, (bound, lo, hi, input_price, output_price) in budgets.items():
            limits[pk] = lo + (hi - lo) * step // scale
            holds[pk] = billing.calculate_cost(
                bound, limits[pk], input_price, output_price
            )
        return limits, holds

    full = quote(scale)
    if estimate or sum(full[1].values()) <= available:
        return full
    minimum = quote(0)
    if sum(minimum[1].values()) > available:
        return (
            minimum  # admission rejects this before writing messages or a reservation
        )
    low, high = 0, scale
    while low < high:
        mid = (low + high + 1) // 2
        if sum(quote(mid)[1].values()) <= available:
            low = mid
        else:
            high = mid - 1
    return quote(low)


def reserve_turn(
    user,
    conversation,
    content,
    model_ids=None,
    request_id=None,
    thinking=None,
    reasoning=None,
    edit_of=None,
    expected_leaf=UNSPECIFIED,
    *,
    estimate=False,
    image_ids=None,
):
    with transaction.atomic():
        account = (
            Account.objects.get(user=user) if estimate else _locked_account(user.pk)
        )
        user = (
            get_user_model()
            .objects.filter(pk=user.pk, is_active=True)
            .only("id", "is_superuser")
            .first()
        )
        if user is None:
            raise PermissionDenied("این حساب غیرفعال است.")
        chats = (
            Conversation.objects.all()
            if estimate
            else Conversation.objects.select_for_update()
        )
        chat = chats.filter(
            user=user,
            pk=conversation.pk if conversation else None,
            created_at__gte=timezone.now() - timedelta(days=30),
        ).first()
        if chat is None and not (estimate and conversation is None and edit_of is None):
            raise ValidationError("این گفتگو دیگر وجود ندارد.")
        if chat and request_id and chat.messages.filter(request_id=request_id).exists():
            raise RequestConflict(
                "این درخواست قبلاً ثبت شده است. تاریخچه را بررسی کنید."
            )
        branch = BranchState(chat) if chat else None
        if branch:
            branch.check_leaf(expected_leaf)
        history_ids = branch.path if branch else []
        if edit_of is not None:
            history_ids = branch.prefix(edit_of)
            replies = list(
                chat.messages.filter(parent_id=edit_of, role="assistant")
                .only("model_id", "thinking_level", "reasoning_settings")
                .order_by("pk")
            )
            if model_ids is None:
                model_ids = [r.model_id for r in replies if r.model_id is not None]
            thinking, reasoning = dict(thinking or {}), dict(reasoning or {})
            for r in replies:
                key = str(r.model_id)
                if (
                    r.model_id in model_ids
                    and key not in reasoning
                    and key not in thinking
                ):
                    if r.thinking_level and not r.reasoning_settings:
                        thinking[key] = r.thinking_level
                    else:
                        reasoning[key] = r.reasoning_settings
        if model_ids is None:
            raise ValidationError("مدل‌های این درخواست را انتخاب کنید.")
        thinking = {} if thinking is None else thinking
        if not isinstance(thinking, dict) or set(thinking) - {
            str(pk) for pk in model_ids
        }:
            raise ValidationError("تنظیم Thinking فقط برای مدل‌های انتخاب‌شده مجاز است.")
        reasoning = {} if reasoning is None else reasoning
        if (
            not isinstance(reasoning, dict)
            or set(reasoning) - {str(pk) for pk in model_ids}
            or set(reasoning).intersection(thinking)
        ):
            raise ValidationError(
                "تنظیم استدلال باید برای هر مدل انتخاب‌شده فقط یک‌بار ارسال شود."
            )
        if not 1 <= len(model_ids) <= 3 or len(set(model_ids)) != len(model_ids):
            raise ValidationError("یک تا سه مدل متفاوت انتخاب کنید.")
        models = require_models(user, model_ids)
        if len(model_ids) > 1 and not SystemSettings.comparison_enabled():
            raise ValidationError(
                "مقایسهٔ مدل‌ها غیرفعال است. برای این پیام یک مدل انتخاب کنید."
            )
        if not estimate and _expire_locked(user.pk, timezone.now()):
            account.refresh_from_db()
        if chat and chat.messages.filter(role="user", status="running").exists():
            raise RequestConflict("در این گفتگو درخواستی در حال پردازش است.")
        attachments = images.resolve_images(user, chat, image_ids, edit_of, estimate)
        if not content.strip() and not attachments:
            raise ValidationError("پیام یا تصویر لازم است.")
        plans = _admission_plan(
            chat, models, content, thinking, reasoning, history_ids, attachments
        )
        available = billing.balance(account)["credit_available_rial"]
        try:
            limits, holds = priced_outputs(plans, available, estimate)
        except ConfigurationError as exc:
            raise ValidationError(exc.messages) from None
        required = sum(holds.values())
        if estimate:
            return {
                "required_rial": required,
                "available_rial": available,
                "models": holds,
            }
        if required > available:
            raise ValidationError(
                {
                    "detail": "اعتبار باقی‌مانده شما برای ارسال این درخواست کافی نیست.",
                    "required_rial": required,
                    "available_rial": available,
                }
            )
        account.credit_reserved_rial += required
        billing.save_balance(account)
        if edit_of is not None:
            chat.messages.filter(pk=edit_of).update(selected_version=False)
        turn = Message.objects.create(
            previous_turn_id=history_ids[-1] if history_ids else None,
            selected_version=True,
            conversation=chat,
            role="user",
            content=content,
            status="running",
            request_id=request_id or uuid.uuid4(),
            lease_until=timezone.now() + LEASE,
        )
        images.bind_images(turn, attachments)
        jobs = []
        for model, messages, bound, level, origin, settings in plans:
            limit = limits[model.pk]
            limited = limit if limit < model.max_output_tokens else None
            model.max_output_tokens = (
                limit  # Request-local snapshot shared by JSON and SSE.
            )
            reply = Message.objects.create(
                conversation=chat,
                role="assistant",
                model=model,
                parent=turn,
                status="running",
                input_bound=bound,
                reserved_tokens=bound + limit,
                limited_output_tokens=limited,
                reserved_credit_rial=holds[model.pk],
                billing_status="reserved",
                **model.tariff.snapshot(model),
                input_price_snapshot_rial=model.input_price_per_million_rial,
                output_price_snapshot_rial=model.output_price_per_million_rial,
                thinking_level=level,
                reasoning_settings=settings,
                reasoning_origin=origin,
            )
            jobs.append(Job(reply, model, messages))
        return turn, jobs


@transaction.atomic
def select_version(user, conversation, anchor, target, expected_leaf):
    _locked_account(user.pk)
    _expire_locked(user.pk, timezone.now())
    chat = get_object_or_404(
        Conversation.objects.select_for_update(),
        user=user,
        pk=conversation.pk,
        created_at__gte=timezone.now() - timedelta(days=30),
    )
    if chat.messages.filter(role="user", status="running").exists():
        raise RequestConflict("تا پایان پاسخ یا توقف آن، تغییر نسخه ممکن نیست.")
    branch = BranchState(chat)
    branch.check_leaf(expected_leaf)
    branch.prefix(anchor)
    if target not in branch.versions(anchor):
        raise NotFound("نسخهٔ انتخاب‌شده متعلق به این نوبت نیست.")
    if anchor != target:
        chat.messages.filter(pk=anchor).update(selected_version=False)
        chat.messages.filter(pk=target).update(selected_version=True)


def _usage(reply, output_bytes, reasoning_bytes, usage):
    if isinstance(usage, tuple):
        incoming, outgoing = usage
        usage = Usage(incoming, outgoing, incoming + outgoing)
    if usage is not None and usage.total is not None:
        return usage, "reported"
    if not output_bytes and not reasoning_bytes:
        return (usage, "partial") if usage else (Usage(None, None, None), "unknown")
    # When only one side was reported, estimate only the missing side.
    usage = usage or Usage(None, None, None)
    incoming = reply.input_bound if usage.incoming is None else usage.incoming
    outgoing = usage.outgoing
    source = "estimate_in"
    if outgoing is None:
        reasoning_estimate = (
            reasoning_bytes if usage.reasoning is None else usage.reasoning
        )
        size = output_bytes + reasoning_estimate
        outgoing = max(
            usage.reasoning or 0, min(reply.reserved_tokens - reply.input_bound, size)
        )
        source = "estimated" if usage.incoming is None else "estimate_out"
    return Usage(
        incoming, outgoing, incoming + outgoing, usage.reasoning, usage.cached
    ), source


def settle_usage(
    account, reply, output_bytes: int, reasoning_bytes: int, usage, *, turn=None
) -> int:
    """Account and work item are locked by the caller, which persists the terminal state."""
    user_id = account.user_id
    counts, source = _usage(reply, output_bytes, reasoning_bytes, usage)
    # With no total or visible text, only the reported lower bound is chargeable.
    accounted = counts.total
    if accounted is None:
        accounted = (counts.incoming or 0) + (counts.outgoing or counts.reasoning or 0)
    if accounted > reply.reserved_tokens:
        # Never underreport actual billable usage from a non-conforming service.
        log.warning("llm_reported_usage_exceeds_hold reply_id=%s", reply.pk)
    if accounted:
        account.tokens_used += min(accounted, reply.reserved_tokens)
        account.save(update_fields=["tokens_used"])
    reply.input_tokens = counts.incoming
    reply.output_tokens = counts.outgoing
    reply.total_tokens = counts.total
    reply.cached_input_tokens = counts.cached
    reply.reasoning_tokens = counts.reasoning
    reply.usage_source = source
    entry = billing.settle(account, turn, reply, counts, source, accounted)
    if entry or accounted:
        ledger, _ = ModelUsage.objects.get_or_create(
            user_id=user_id, model_id=reply.model_id
        )
        ledger.input_tokens += counts.incoming or 0
        ledger.output_tokens += counts.outgoing or 0
        ledger.unsplit_tokens += (
            accounted - (counts.incoming or 0) - (counts.outgoing or 0)
        )
        if entry:
            ledger.billed_rial -= entry.amount_rial
            ledger.billed_requests += 1
        ledger.save()
    return accounted


def finish_reply(
    reply_id,
    status,
    text="",
    usage=None,
    error="",
    reasoning=None,
    reasoning_bytes=0,
    *,
    finished_at=None,
):
    finished_at = finished_at or timezone.now()
    if status not in {"completed", "failed", "cancelled"}:
        raise ValueError("Invalid reply state")
    with transaction.atomic():
        try:
            user_id, parent_id = (
                Message.objects.filter(pk=reply_id)
                .values_list("conversation__user_id", "parent_id")
                .get()
            )
        except Message.DoesNotExist:
            return "cancelled", None  # Owner removed after the lease was recovered.
        account = _locked_account(user_id)
        turn = Message.objects.select_for_update().filter(pk=parent_id).first()
        if turn is None:
            return "cancelled", None
        reply = Message.objects.get(pk=reply_id)
        if reply.status != "running":
            return reply.status, reply.response_duration_ms  # Fence late writers.
        if turn.cancel_requested or reply.cancel_requested or status == "cancelled":
            status = "cancelled"
            if not turn.cancel_requested and not reply.cancel_requested:
                turn.cancel_requested = True
                turn.save(update_fields=["cancel_requested"])
        reply.response_duration_ms = (
            None if error == EXPIRED else reply.elapsed_ms(finished_at)
        )
        reply.status = status
        reply.content = text
        reply.reasoning_content = reasoning
        reply.error = error[:240]
        settle_usage(
            account, reply, len(text.encode()), reasoning_bytes, usage, turn=turn
        )
        reply.reserved_tokens = 0
        reply.save(
            update_fields=[
                "status",
                "content",
                "input_tokens",
                "output_tokens",
                "usage_source",
                "total_tokens",
                "reasoning_tokens",
                "cached_input_tokens",
                "reasoning_content",
                "error",
                "reserved_tokens",
                "cost_rial",
                "reserved_credit_rial",
                "billing_status",
                "billing_source",
                "response_duration_ms",
            ]
        )
        _close_turn_if_done(turn)
        return status, reply.response_duration_ms
